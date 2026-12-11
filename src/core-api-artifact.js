"use strict";

const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { ApiError } = require("./core-api-access");
const { declaredOutputs } = require("./agent-integration/task-deliverables");

const MAX_SIZE = 2 * 1024 * 1024;
const identity = stat => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;

async function readVerifiedArtifact(project, name) {
  const file = project.artifacts?.find(item => item.name === name && item.status === "verified_file");
  const unavailable = () => new ApiError(404, "ARTIFACT_UNAVAILABLE", "This verified project file is unavailable or has changed.");
  if (project.stage !== "completed" || !file?.identity || !path.isAbsolute(project.cwd || "") ||
      !project.scope?.openablePaths?.includes(file.name)) throw unavailable();
  try { declaredOutputs([file.name]); } catch { throw unavailable(); }

  let handle;
  try {
    const root = await fs.realpath(project.cwd);
    const full = path.join(root, file.name);
    if (file.path !== full || await fs.realpath(full) !== full) throw unavailable();
    handle = await fs.open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = await handle.stat();
    if (!before.isFile() || identity(before) !== file.identity) throw unavailable();
    if (before.size > MAX_SIZE) throw new ApiError(413, "ARTIFACT_TOO_LARGE", "Download files over 2 MiB from the Mac Workspace.");
    const bytes = Buffer.alloc(before.size + 1);
    let total = 0;
    while (total < bytes.length) {
      const { bytesRead } = await handle.read(bytes, total, bytes.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total !== before.size || identity(await handle.stat()) !== file.identity) throw unavailable();
    return { name: path.basename(file.name), size: total, base64: bytes.subarray(0, total).toString("base64") };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw unavailable();
  } finally {
    await handle?.close();
  }
}

module.exports = { readVerifiedArtifact };
