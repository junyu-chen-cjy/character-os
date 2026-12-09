"use strict";

const path = require("node:path");
const { digest, quoteReport } = require("./dispatch-authorization");
const { sameProject } = require("./task-deliverables");

const pendingWrite = new Set(["dispatching", "locating", "switching_model", "queued", "delivered",
  "started", "awaiting_approval", "unknown", "unconfirmed", "reply_observed"]);
const refOf = goal => goal.scope?.projectRef || goal.taskId;
const projectName = goal => path.basename(goal.cwd || goal.scope.cwd);

function projectHeads(goals) {
  const heads = new Map();
  for (const goal of goals) {
    if (goal.scope?.cwd && goal.scope?.goal) heads.set(refOf(goal), goal);
  }
  return [...heads.values()].reverse();
}

function resolveProject(goals, { sessionId, request = "" }) {
  const heads = projectHeads(goals);
  const text = request.toLowerCase();
  const matching = fields => heads.filter(goal => fields(goal).some(value => value && text.includes(value.toLowerCase())));
  const explicitId = matching(goal => [goal.taskId, refOf(goal)]);
  if (explicitId.length) return explicitId.length === 1 ? explicitId[0] : null;
  const artifact = matching(goal => (goal.scope.verifyPaths || []).map(file => path.dirname(file)).filter(folder => folder !== "."));
  if (artifact.length) return artifact.length === 1 ? artifact[0] : null;
  const named = matching(goal => [goal.cwd, projectName(goal)]);
  if (named.length) return named.length === 1 ? named[0] : null;
  const refsInChat = new Set(goals.filter(goal => goal.chatOrigin?.sessionId === sessionId).map(refOf));
  const own = heads.filter(goal => refsInChat.has(refOf(goal)));
  if (own.length) return own.length === 1 ? own[0] : null;
  return heads.length === 1 ? heads[0] : null;
}

function projectSummary(goal) {
  return {
    id: goal.taskId, projectId: refOf(goal), project: projectName(goal), cwd: goal.scope.cwd,
    phase: goal.purpose, stage: goal.stage, success: goal.scope.success, files: goal.scope.verifyPaths,
    checkpoint: goal.projectEvidence?.checkpoint || goal.baseline?.head || null,
    reason: goal.error || goal.waitingReason || null, retryAt: goal.retryAt ?? null,
  };
}

function inheritedContext(goal, store) {
  const steps = (goal.steps || []).slice(-6).map(step => ({
    purpose: step.purpose, client: step.client, taskId: step.taskId, stage: step.stage, evidence: step.evidence,
  }));
  const child = goal.scope.shareReport && store.get(goal.reviewTaskId || goal.lastTaskId);
  const report = child?.turnId && quoteReport("", child.result) ? child.result.slice(0, 1400) : null;
  return {
    rootGoal: goal.scope.priorProject?.rootGoal || goal.scope.goal,
    priorGoal: goal.scope.goal,
    success: goal.scope.success,
    files: goal.scope.verifyPaths,
    checkpoint: goal.projectEvidence?.checkpoint || goal.baseline?.head || null,
    outcome: goal.stage, issue: goal.error || goal.waitingReason || null,
    steps, ...(report ? { report } : {}),
  };
}

function hasUnsettledWrite(projectGoals, store, cwd) {
  return projectGoals.some(goal => {
    if (!sameProject(goal.cwd, cwd) || goal.action?.access !== "write") return false;
    const task = goal.action.taskId && store.get(goal.action.taskId);
    return task && pendingWrite.has(task.stage);
  });
}

function approvedWorkspace(snapshot) {
  return digest([snapshot.identity, snapshot.branch, snapshot.head, snapshot.changed, snapshot.files]);
}

module.exports = { refOf, projectHeads, projectSummary, resolveProject, inheritedContext, hasUnsettledWrite, approvedWorkspace };
