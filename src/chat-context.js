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

function collaborationRequest(text) {
  const goal = text.trim().replace(/^(?:请|請|帮我|幫我|please\s+)\s*/i, "");
  if (/^(?:先)?(?:让|讓|叫)?(?:它|Codex\s*|Antigravity\s*)?(?:先)?(?:停止|中止|打断|打斷)(?!监督|監督)(?:\s*(?:当前|當前|这个|這個|正在|任务|工作|执行|執行|一下|$))|^(?:stop|interrupt) (?:the |its )?(?:current|active|running) (?:agent |codex )?(?:task|turn)/i.test(goal)) return "cancel_agent_task";
  if (/^(?:给|給|向).{0,26}(?:正在执行|正在執行|运行中|運行中|当前任务|當前任務).{0,18}(?:补充|補充|追加要求)|^(?:steer|supplement) (?:the |its )?(?:active|running|current) (?:agent |codex )?(?:task|turn)/i.test(goal)) return "supplement_agent_task";
  if (/^(?:(?:再|接着|接著)\s*)?(?:问|問)(?:一下|一问|一問)?\s*(?:它|Codex\b|Antigravity\b)|^(?:再问|再問)(?:一下|一问|一問)|^(?:(?:再|然后|然後)\s*)?(?:让|讓|告诉|告訴)\s*(?:它|Codex\b|Antigravity\b).{0,24}(?:补充|補充|解释|解釋|继续|繼續|刚才|剛才|换一种|換一種|再提|再给|再給|提出)|^(?:ask|tell) (?:it|(?:codex|antigravity)\b).{0,28}(?:why|explain|continue|previous|another)|^follow up (?:with|on)\b/i.test(goal)) return "send_agent_message";
  return "";
}

function autonomousRequest(text) {
  if (/\bprepare_autonomous_goal\b|自主协调|自主執行|自主执行|尽量不要打扰|盡量不要打擾|\b(?:autonomous goal|work autonomously)\b/i.test(text)) {
    return !/只(?:问|查询|介绍|解释|推荐)|如何|怎么配置|what is|how (?:does|to)/i.test(text);
  }
  return /^(?:请|請|帮我|幫我|请帮我|help me|please)[\s\S]{0,120}(?:开发|開發|完成|完善|改进|修复|研究|build|develop|implement|improve|fix|research)[\s\S]{0,200}(?:检查|核实|复核|验证|质量|测试|verify|review|test)[\s\S]{0,140}(?:交付|deliver|汇报|報告|报告|发现问题|必要|修正|final|report|if needed)/i.test(text)
    && !/\b(?:codex|antigravity)\b|(?:确认|批准).{0,4}(?:两步|三步|四步)|只(?:生成|制定).{0,8}(?:计划|方案)/i.test(text);
}

function autonomousControl(text) {
  const goal = text.trim().replace(/^(?:(?:请|請|先|暂时|暫時|please)\s*)+/i, "");
  if (/^(?:暂停|暫停)(?:一下|当前目标|這個目標|这个目标|自主任务|自主任務|(?:当前|这个|這個)?项目|專案)|^pause (?:this |the )?(?:goal|workflow|project)/i.test(goal)) return "pause";
  if (/^(?:恢复|恢復|继续|繼續)(?:已暂停|已暫停).{0,16}(?:项目|專案|目标|目標)|^resume (?:the |this )?paused (?:project|goal)/i.test(goal)) return "resume";
  if (/^(?:取消|撤销|撤銷).{0,28}(?:目标|目標|自主任务|自主任務|goal:)|^(?:cancel|revoke) (?:this |the )?(?:goal|workflow)/i.test(goal)) {
    return /^(?:撤销|撤銷|revoke)/i.test(goal) ? "revoke" : "cancel";
  }
  return "";
}

function projectIterationRequest(text) {
  const input = text.trim();
  if (/(?:项目|專案|project).{0,12}(?:进度|進度|状态|狀態|status|progress)|(?:查看|列出|show|list).{0,12}(?:持续项目|项目目标|project goals|persistent projects)/i.test(input)) return "status";
  if (/(?:告诉|告訴|介绍|介紹|解释|解釋|怎么|如何|how (?:can|do|to)).{0,25}(?:继续|繼續|continue)/i.test(input)) return "";
  // A named project or artifact folder can be longer than the short intent phrase.
  // Keep the extended match in the same explicit request clause.
  if (/(?:^|[。！？!?；;\n])\s*(?:(?:请|請|帮我|幫我)\s*)?(?:继续|繼續|接着|接著|迭代)[^。！？!?；;\r\n]{0,120}(?:项目|專案)/u.test(input)) return "iterate";
  if (/\bprepare_project_iteration\b|(?:继续|繼續|接着|接著|迭代).{0,16}(?:项目|專案)|(?:不满意|不滿意).{0,24}(?:前端|界面|介面).{0,28}(?:优化|優化|改进|改善)|^(?:请|請)?等.{0,9}(?:额度|額度).{0,8}(?:恢复|恢復|重置).{0,8}(?:继续|繼續)|(?:之前|上次|刚才|剛才).{0,16}(?:遗留|遺留).{0,10}(?:问题|問題)|\b(?:continue|iterate on|rework) (?:the |that |this |previous )?project\b|^(?:please )?wait for (?:the )?quota.{0,25}(?:resume|continue)\b/i.test(input)) return "iterate";
  return "";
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

module.exports = { buildChatMessages, planDecision, taskFollowUp, continuationRequest, memoryRequest, collaborationRequest,
  autonomousRequest, autonomousControl, projectIterationRequest };
