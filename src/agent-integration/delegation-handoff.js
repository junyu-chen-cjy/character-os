"use strict";

const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const runGit = promisify(execFile);

const { exactTarget, buildHandoffMessage } = require("./dispatch-authorization");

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

async function advanceHandoffs({ taskStore, registry, getCheckpoint = readCheckpoint, since = -Infinity, signal, now = Date.now }) {
  for (const pending of taskStore.pending({ since })) {
    if (signal?.aborted) break;
    if (pending.stage !== "completed" || !pending.handoff) continue;
    if (taskStore.requireAuthorization && pending.client !== "codex") {
      taskStore.update(pending.taskId, { handoffStatus: "paused", handoffError: "The original client has no verified completion signal for this turn." });
      continue;
    }
    if (pending.handoffExpiresAt && pending.handoffExpiresAt <= now()) {
      taskStore.update(pending.taskId, { handoffStatus: "paused", handoffError: "Handoff authorization expired." });
      continue;
    }
    const approved = pending.handoff;
    const origin = approved.chatOrigin || pending.chatOrigin;
    if (taskStore.requireAuthorization && !taskStore.getApproval(origin?.planId)?.operations?.continuation) {
      taskStore.update(pending.taskId, { handoffStatus: "paused", handoffError: "The original continuation approval cannot be verified. Review a new plan." });
      continue;
    }
    if (approved.decisionId && (!pending.result || (approved.replyContains && !pending.result.includes(approved.replyContains)))) {
      taskStore.update(pending.taskId, { handoffStatus: "paused", handoffError: "The exact completed report did not meet the approved success condition." });
      continue;
    }
    const checkpoint = approved.shareReply || approved.decisionId ? null : await getCheckpoint(pending.cwd);
    if (signal?.aborted) break;
    const task = taskStore.claimHandoff(pending.taskId);
    if (!task) continue;
    const ownership = taskStore.watchHandoffAbort(task.taskId);
    const dispatchSignal = signal ? AbortSignal.any([signal, ownership.signal]) : ownership.signal;
    try {
      const message = buildHandoffMessage(task, checkpoint);
      if (!message) {
        taskStore.update(task.taskId, { handoffStatus: "paused", handoffError: "The reply could not be shared within the approved data scope." });
        continue;
      }
      const result = await registry.delegateMessage({
        ...task.handoff.target, message, signal: dispatchSignal, originalRequest: task.request, handoffCheckpoint: checkpoint,
        taskDetails: { parentTaskId: task.taskId,
          ...(approved.decisionId ? { decisionId: approved.decisionId } : {}),
          ...(approved.chatOrigin || task.chatOrigin ? { chatOrigin: approved.chatOrigin || task.chatOrigin } : {}) },
      });
      taskStore.update(task.taskId, {
        handoffStatus: result.stage || "failed",
        nextTaskId: result.taskId || null,
        handoffError: result.error || "",
      });
    } catch {
      taskStore.update(task.taskId, { handoffStatus: "unconfirmed", handoffError: "Handoff delivery could not be verified." });
    } finally {
      ownership.release();
    }
  }
}

module.exports = { exactTarget, readCheckpoint, advanceHandoffs };
