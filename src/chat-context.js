"use strict";

const { desktopIntent } = require("./computer-use/request-scope");

function isToolTurn(message) {
  return Boolean(message?.computerUse || message?.computerTask || message?.steps?.length);
}

function buildChatMessages(history, current, { isolated, remote }) {
  const messages = [];
  if (!isolated) {
    const replies = new Map();
    let user = null;
    for (const item of history) {
      if (item === current) break;
      if (item.agentEvent || item.planDecision) continue;
      if (item.role === "user") user = item;
      else if (user && (!item.replyTo || item.replyTo === user.id)) {
        replies.set(user, item);
        user = null;
      }
    }
    for (const [goal, reply] of replies) {
      // A tool turn is one unit, even if the desktop outcome is local-only.
      if (isToolTurn(reply) || goal.executionIntent || desktopIntent(goal.text) || (remote && (goal.localOnly || reply.localOnly))) continue;
      if (goal.text && reply.text) messages.push({ role: "user", content: goal.text }, { role: "assistant", content: reply.text });
    }
  }
  if (current?.text) messages.push({ role: "user", content: current.text });
  return messages;
}

function planDecision(text) {
  const normalized = text.trim().replace(/[。.!！]+$/u, "").trim().toLowerCase();
  if (/^(确认|確認|执行|執行|可以|同意|批准|approve|confirm|proceed|go ahead|yes)$/u.test(normalized)) return "approve";
  if (/^(取消|撤销|撤銷|拒绝|拒絕|不执行|不執行|cancel|decline|reject)$/u.test(normalized)) return "cancel";
  return "";
}

function taskFollowUp(text) {
  const namedClient = /\bcodex\b/i.test(text) ? "codex" : /\bantigravity\b/i.test(text) ? "antigravity" : "";
  const reporting = /刚才|剛才|上一|上次|之前|回复了什么|回覆了什麼|怎么没回答|怎麼沒回答|what did|last reply|any update|why didn.t you (?:answer|reply)/i.test(text);
  const query = /回复|回覆|回答|结果|結果|进度|進度|完成|reply|report|answer|update|finish|result/i.test(text);
  const taskReference = /(?:刚才|剛才|上次|之前).{0,16}(?:任务|任務|委托|委託)|\b(?:last|previous) (?:task|delegation)\b|^(?:你(?:怎么|怎麼|为什么|為什麼)(?:没|沒)(?:有)?回答我|why didn.t you (?:answer|reply))/i.test(text.trim());
  return reporting && query && (namedClient || taskReference) ? { client: namedClient } : null;
}

module.exports = { buildChatMessages, planDecision, taskFollowUp };
