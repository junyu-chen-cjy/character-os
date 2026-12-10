"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);

function scopePaths(values) {
  if (!Array.isArray(values) || values.length > 8 || values.some(value => typeof value !== "string" || value.length > 240
      || /[\\\u0000-\u001f]/u.test(value) || value.split("/").some(part => !part || part.startsWith(".") || part === "node_modules")
      || /(?:^|[./_-])(?:credentials?|secrets?|id_rsa|id_ed25519)(?:[./_-]|$)|\.(?:pem|key|p12)$/i.test(value))) {
    throw new Error("Select at most eight exact, project-relative non-sensitive files.");
  }
  return [...new Set(values)];
}

async function fingerprintFile(root, name) {
  const file = path.join(root, name);
  try {
    if (await fs.realpath(file) !== file) return { state: "unverified" };
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return { state: "unverified" };
    const data = await fs.readFile(file);
    return { state: "file", size: data.length, hash: createHash("sha256").update(data).digest("hex"), mode: stat.mode };
  } catch (error) {
    return { state: error.code === "ENOENT" ? "absent" : "unverified" };
  }
}

async function observeProject(root, paths) {
  const git = async (...args) => (await exec("git", ["--no-optional-locks", "-C", root, ...args],
    { timeout: 4000, maxBuffer: 32768 })).stdout;
  const [top, head, branch, status, st] = await Promise.all([
    git("rev-parse", "--show-toplevel"), git("rev-parse", "HEAD"), git("branch", "--show-current"),
    git("status", "--porcelain=v1", "-z", "-uall", "--no-renames"),
    fs.stat(root),
  ]);
  if (await fs.realpath(top.trim()) !== root || !st.isDirectory()) throw new Error("The exact Git project could not be verified.");
  const rows = status.split("\0").filter(Boolean);
  if (rows.length > 32) throw new Error("The working tree has too many changes for bounded verification.");
  const approved = new Set(scopePaths(paths));
  const changed = Object.fromEntries(rows.map(row => [row.slice(3), row.slice(0, 2)]));
  const names = [...new Set([...approved, ...Object.keys(changed)])];
  const files = await Promise.all(names.map(async name => {
    try { scopePaths([name]); } catch {
      // Existing sensitive paths may be present. Avoid reading them or claiming
      // that their contents were verified.
      throw new Error("A working-tree path cannot be independently verified within this scope.");
    }
    return [name, await fingerprintFile(root, name)];
  }));
  if (files.some(([, item]) => item.state === "unverified")) throw new Error("A project file could not be verified safely.");
  return { head: head.trim(), branch: branch.trim(), identity: `${st.dev}:${st.ino}`, changed, files: Object.fromEntries(files) };
}

function sameEvidence(left, right) {
  return left?.state === right?.state && left?.hash === right?.hash && left?.mode === right?.mode;
}

function withinProjectScope(before, after, writable) {
  if (before.head !== after.head || before.branch !== after.branch || before.identity !== after.identity) return false;
  for (const name of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
    if (!writable.includes(name) && (before.changed[name] !== after.changed[name]
        || !sameEvidence(before.files[name], after.files[name]))) return false;
  }
  return true;
}

function parseReview(result, action, paths) {
  if (typeof result !== "string" || result.length > 4200) return null;
  const source = result.trim();
  const body = /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i.exec(source)?.[1] || source;
  let review;
  try { review = JSON.parse(body); } catch { return null; }
  if (review?.check !== action.challenge || !["pass", "issues", "blocked"].includes(review.verdict)
      || !Array.isArray(review.checked) || new Set(review.checked).size !== review.checked.length
      || review.checked.some(name => !paths.includes(name))
      || (review.verdict !== "blocked" && review.checked.length !== paths.length)
      || !Array.isArray(review.findings) || review.findings.length > 4
      || (review.verdict === "issues" && review.findings.length === 0)
      || (review.verdict === "pass" && review.findings.length !== 0)
      || review.findings.some(item => !item || typeof item.issue !== "string" || !item.issue.trim() || item.issue.length > 400
        || (item.excerpt !== undefined && (typeof item.excerpt !== "string" || item.excerpt.length > 250))
        || !paths.includes(item.path))) return null;
  const entries = Array.isArray(review.checks) ? review.checks.slice(0, 6) : [];
  if (review.verdict === "pass" && entries.some(check => ["issues", "blocked"].includes(check?.verdict))) return null;
  const checks = entries.map(check => {
    if (typeof check === "string") return check.trim().slice(0, 350);
    if (check?.verdict !== "pass" || typeof check.evidence !== "string" || !check.evidence.trim()) return "";
    const name = typeof check.name === "string" ? check.name.trim().slice(0, 80) : "";
    return [name, check.evidence.trim()].filter(Boolean).join(" · ").slice(0, 350);
  }).filter(Boolean);
  return { verdict: review.verdict, findings: review.findings, checks,
    structuredChecksOnly: checks.length > 0 && !entries.some(check => typeof check === "string" && check.trim()),
    reason: typeof review.reason === "string" ? review.reason.trim().slice(0, 350) : "" };
}

async function verifyFindings(root, findings, observed) {
  for (const { path: name, excerpt } of findings) {
    if (typeof excerpt !== "string" || excerpt.trim().length < 6 || !observed[name]?.hash) return false;
    try {
      scopePaths([name]);
      const file = path.join(root, name);
      if (await fs.realpath(file) !== file || (await fs.stat(file)).size > 2 * 1024 * 1024) return false;
      const data = await fs.readFile(file);
      if (createHash("sha256").update(data).digest("hex") !== observed[name].hash || !data.toString("utf8").includes(excerpt)) return false;
    } catch { return false; }
  }
  return true;
}

module.exports = { scopePaths, observeProject, withinProjectScope, sameEvidence, parseReview, verifyFindings };
