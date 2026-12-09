"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { projectIterationRequest, autonomousControl } = require("../src/chat-context");
const { resolveProject, inheritedContext, hasUnsettledWrite, approvedWorkspace } = require("../src/agent-integration/project-history");
const { matchesReviewReceipt } = require("../src/agent-integration/antigravity-turns");

test("an explicit new chat can locate one project and distinguish different phases and artifact folders", () => {
  const goal = (id, artifact, link) => ({ taskId: id, cwd: "/work/site", chatOrigin: { sessionId: "original" },
    scope: { cwd: "/work/site", goal: "Approved scope", verifyPaths: [artifact + "/index.html"], ...(link ? { projectRef: link } : {}) } });
  const earlier = goal("goal:one", "checklist");
  const current = goal("goal:two", "checklist", earlier.taskId);
  const other = goal("goal:three", "kanban");
  const goals = [earlier, current, other];
  assert.equal(resolveProject(goals, { sessionId: "new", request: "继续刚才的项目" }), null);
  assert.equal(resolveProject(goals, { sessionId: "new", request: "继续 checklist 项目" }), current);
  assert.equal(resolveProject(goals, { sessionId: "new", request: "继续 /work/site 的 goal:one 项目" }), current);
  assert.equal(resolveProject(goals.slice(0, 2), { sessionId: "new" }), current);
  assert.equal(projectIterationRequest("我不满意前端，重新优化一下"), "iterate");
  assert.equal(projectIterationRequest("如何继续项目"), "");
  assert.equal(projectIterationRequest("天气怎么样？"), "");
  assert.equal(autonomousControl("暂时暂停项目"), "pause");
});

test("the actual continuation request with a long artifact folder routes to its original project", () => {
  const artifact = "project-67-task-list-xe09v";
  const request = `6.8 续接验收。继续之前的 ${artifact} 今日清单项目。只做只读验收，沿用原来的交付文件和功能验收条件，只准备一个新的批准卡。请从项目记录识别项目，保持原文件，不共享以前的报告。`;
  const original = { taskId: "goal:checklist", cwd: "/work/demo",
    scope: { cwd: "/work/demo", goal: "今日清单", verifyPaths: [artifact + "/index.html"] } };
  assert.equal(projectIterationRequest(request), "iterate");
  assert.equal(resolveProject([original], { sessionId: "new-chat", request }), original);
  assert.equal(projectIterationRequest(`怎么继续之前的 ${artifact} 今日清单项目？`), "");
  assert.equal(projectIterationRequest("继续等待当前这次较长输出完成。公司下周还有个关于预算的会议项目。"), "");
});

test("only previously allowed reports enter the inherited context; unresolved writes remain a fence", () => {
  const goal = { cwd: "/work/site", stage: "blocked", lastTaskId: "last", scope: { goal: "approved", success: "works",
    verifyPaths: ["index.html"], shareReport: false }, action: { access: "write", taskId: "last" }, steps: [] };
  const store = { get: () => ({ turnId: "native", result: "Actual report", stage: "reply_observed" }) };
  assert.equal(inheritedContext(goal, store).report, undefined);
  assert.equal(hasUnsettledWrite([goal], store, "/work/site"), true);
  goal.action.access = "read_only";
  assert.equal(hasUnsettledWrite([goal], store, "/work/site"), false);
  const checkpoint = { identity: "1:2", branch: "main", head: "base", changed: {}, files: { "index.html": { hash: "a" } } };
  assert.notEqual(approvedWorkspace(checkpoint), approvedWorkspace({ ...checkpoint, files: { "index.html": { hash: "b" } } }));
});

test("a clipped Antigravity receipt requires the exact session, acknowledgement, time and native message identity", () => {
  const challenge = randomUUID();
  const marker = "Character OS review receipt " + challenge;
  const action = { challenge, correlationMarker: marker };
  const task = { sessionId: "exact", sentAt: 1340, priorTurnIds: [], deliveryStatus: "delivered",
    submissionAcknowledgedAt: 1900, dispatchReceipt: { slot: "goal:2" } };
  const turn = { startedAt: 1000, inputIdentity: "native-hash", prompt: marker + "\n<transcript clipped>" };
  assert.equal(matchesReviewReceipt(task, turn, action, "exact"), true);
  assert.equal(matchesReviewReceipt(task, turn, action, "other"), false);
  assert.equal(matchesReviewReceipt({ ...task, deliveryStatus: "unconfirmed" }, turn, action, "exact"), false);
  assert.equal(matchesReviewReceipt(task, { ...turn, startedAt: 8000 }, action, "exact"), false);
  assert.equal(matchesReviewReceipt(task, { ...turn, prompt: "a pasted old report with " + marker }, action, "exact"), false);
});
