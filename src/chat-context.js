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
  if (continuationRequest(text)) return null;
  // The local shortcut is for an actual question. Mentions of an earlier
  // result in an imperative instruction belong to the current tool turn.
  const question = /^(?:(?:请|請)\s*)?(?:(?:告诉我|告訴我|查询|查詢|查看|查一下|复述|複述)\s*|(?:刚才|剛才|上次|之前|你(?:怎么|怎麼|为什么|為什麼))|(?:what|why|any update|show|tell me)\b|(?:codex|antigravity)\b)/i;
  if (!question.test(text.trim())) return null;
  const namedClient = /\bcodex\b/i.test(text) ? "codex" : /\bantigravity\b/i.test(text) ? "antigravity" : "";
  const reporting = /刚才|剛才|上一|上次|之前|回复了什么|回覆了什麼|怎么没回答|怎麼沒回答|what did|last reply|any update|why didn.t you (?:answer|reply)/i.test(text);
  const query = /回复|回覆|回答|结果|結果|进度|進度|完成|reply|report|answer|update|finish|result/i.test(text);
  const taskReference = /(?:刚才|剛才|上次|之前).{0,16}(?:任务|任務|委托|委託)|\b(?:last|previous) (?:task|delegation)\b|^(?:你(?:怎么|怎麼|为什么|為什麼)(?:没|沒)(?:有)?回答我|why didn.t you (?:answer|reply))/i.test(text.trim());
  return reporting && query && (namedClient || taskReference) ? { client: namedClient } : null;
}

function continuationRequest(text) {
  return /\bprepare_agent_followup\b/i.test(text)
    || /(?:追加|补挂|補掛|附加).{0,24}(?:后续|後續|接续|接續|下一步)|\b(?:add|attach|schedule)\b.{0,42}\b(?:follow[- ]?up|continuation)\b/i.test(text)
    || /(?:任务|任務|委托|委託).{0,80}(?:追加|补挂|補掛|附加).{0,24}(?:步骤|步驟|检查|檢查|复核|複核|验证|驗證|计划|計畫|方案)/i.test(text);
}

function memoryRequest(text) {
  if (/(?:调用|調用|\b(?:use|call)\b)\s*`?update_memory\b|^(?:(?:请|請|帮我|幫我)\s*)?(?:更正|修正|更新|改正|编辑|編輯).{0,16}(?:记忆|記憶)|\b(?:update|correct|edit)\b.{0,24}\bmemory\b/i.test(text)) return "update_memory";
  if (/^(?:(?:请|請|帮我|幫我)\s*)?(?:记住|記住|(?:实际|實際)?保存.{0,20}(?:记忆|記憶|偏好))|^(?:please\s+)?remember\b/i.test(text)) return "remember";
  return "";
}

module.exports = { buildChatMessages, planDecision, taskFollowUp, continuationRequest, memoryRequest };
