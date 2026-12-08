"use strict";

const fs = require("node:fs/promises");
const { statSync } = require("node:fs");
const path = require("node:path");

// Restrict openable results to ordinary documents and data under the approved project.
const fileTypes = new Set([".md", ".txt", ".csv", ".json", ".pdf", ".png", ".jpg", ".jpeg", ".docx", ".xlsx", ".pptx"]);

function sameProject(left, right) {
  if (!left || !right) return false;
  if (left === right) return true;
  try {
    const a = statSync(left), b = statSync(right);
    return a.isDirectory() && b.isDirectory() && a.dev === b.dev && a.ino === b.ino;
  } catch { return false; }
}

function declaredOutputs(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5 || value.some(file => typeof file !== "string" || file.length > 240
      || file.includes("\\") || file.includes("\0") || file.split("/").some(part => !part || part.startsWith("."))
      || !fileTypes.has(path.extname(file).toLowerCase()))) {
    throw new Error("Declare up to five project-relative document paths, without hidden or parent directories.");
  }
  return [...new Set(value)];
}

async function verifyOutputs(cwd, outputs = [], baseline = {}) {
  if (!outputs.length || !cwd || !path.isAbsolute(cwd)) return [];
  outputs = declaredOutputs(outputs);
  const root = await fs.realpath(cwd).catch(() => null);
  if (!root) return [];
  return Promise.all(outputs.map(async name => {
    try {
      const full = path.join(root, name);
      if (await fs.realpath(full) !== full) return { name, status: "unverified" };
      const stat = await fs.stat(full);
      if (!stat.isFile()) return { name, status: "unverified" };
      const identity = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      return { name, path: full, size: stat.size, identity,
        status: baseline[name] === identity ? "preexisting" : "verified_file" };
    } catch { return { name, status: "unverified" }; }
  }));
}

module.exports = { declaredOutputs, verifyOutputs, sameProject };
