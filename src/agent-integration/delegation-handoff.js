"use strict";

const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const runGit = promisify(execFile);

function exactTarget(confirmation) {
  return {
    client: confirmation.client,
    sessionKey: confirmation.sessionKey,
    project: confirmation.project || "",
    cwd: confirmation.cwd || "",
    createNewSession: Boolean(confirmation.isNewSession),
    selection: { model: confirmation.model, effort: confirmation.effort },
    expectedTarget: {
      key: confirmation.sessionKey,
      cwd: confirmation.cwd || "",
      projectName: confirmation.project || "",
      isBlankDraft: Boolean(confirmation.isBlankDraft),
      title: confirmation.isBlankDraft ? "" : confirmation.sessionTitle,
    },
  };
}

async function readCheckpoint(cwd) {
  const git = async (...args) => {
    try {
      const { stdout } = await runGit("git", ["-C", cwd, ...args], { timeout: 2000, maxBuffer: 8192 });
      return stdout.trim();
    } catch { return ""; }
  };
  const [branch, commit] = await Promise.all([git("branch", "--show-current"), git("rev-parse", "--verify", "HEAD")]);
  return { branch, commit };
}

async function advanceHandoffs({ taskStore, registry, getCheckpoint = readCheckpoint }) {
  for (const pending of taskStore.pending()) {
    if (pending.stage !== "completed" || !pending.handoff) continue;
    const checkpoint = await getCheckpoint(pending.cwd);
    const task = taskStore.claimHandoff(pending.taskId);
    if (!task) continue;
    try {
      const { target, instruction } = task.handoff;
      const message = [
        instruction,
        "",
        "Verified handoff context:",
        `Project: ${task.cwd}`,
        `Branch: ${checkpoint.branch || "unknown"}`,
        `Git checkpoint: ${checkpoint.commit || "unknown"}`,
        `Previous task: ${task.client} reported completion and produced a work report.`,
        "Remaining work: use the approved instruction above and verify the current project state.",
      ].join("\n");
      const result = await registry.delegateMessage({
        ...target, message, originalRequest: task.request,
        taskDetails: { parentTaskId: task.taskId },
      });
      taskStore.update(task.taskId, {
        handoffStatus: result.stage || "failed",
        nextTaskId: result.taskId || null,
        handoffError: result.error || "",
      });
    } catch {
      taskStore.update(task.taskId, { handoffStatus: "unconfirmed", handoffError: "Handoff delivery could not be verified." });
    }
  }
}

module.exports = { exactTarget, advanceHandoffs };
