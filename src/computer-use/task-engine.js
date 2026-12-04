"use strict";

const { randomUUID } = require("node:crypto");
const { streamReply } = require("../chat-provider");
const { CALCULATOR, TEXTEDIT, QQ } = require("./cua-driver");

const DEFAULT_LIMITS = Object.freeze({ actions: 40, observations: 55, modelRequests: 2, executionMs: 50_000, confirmationMs: 180_000 });
const APPS = [
  { bundleId: CALCULATOR, en: "Calculator", zh: "计算器", match: /计算器|計算機|\bcalculator\b/i },
  { bundleId: TEXTEDIT, en: "TextEdit", zh: "文本编辑", match: /文本编辑|文字編輯|\btextedit\b/i },
  { bundleId: QQ, en: "QQ", zh: "QQ", match: /(?<![a-z\d])qq(?![a-z\d])/i },
];
const VERB = /打开|打開|启动|啟動|点击|按下|输入|輸入|键入|草稿|读取|驗證|新建|最小化|切换|\b(open|launch|click|type|enter|read|create|multiply|minimize|draft|verify)\b/i;
const NO_SEND = /不发送|不要发送|禁止发送|别发送|勿发送|不發送|只(?:输入|輸入|保留)(?:草稿|文字)|\b(without sending|do not send|don't send|draft only)\b/i;
const LOCAL_LABELS = {
  open: ["打开应用", "Open application"], calculator_key: ["按计算器按键", "Press Calculator key"],
  calculator_read: ["读取显示结果", "Read Calculator display"], new_document: ["新建空白文稿", "Create blank document"],
  write_text: ["写入文字", "Write text"], read_text: ["核对文字", "Verify document text"],
  select_all: ["全选文字", "Select all text"], minimize: ["最小化窗口", "Minimize window"], restore: ["恢复窗口", "Restore window"],
  qq_draft: ["填写草稿", "Fill draft"], qq_read: ["核对草稿", "Verify draft"],
};

function resolveTaskIntent(goal) {
  if (typeof goal !== "string" || !VERB.test(goal)) return null;
  const matches = APPS.filter((app) => app.match.test(goal));
  return matches.length === 1 ? matches[0] : null;
}

function extractText(goal, verb) {
  const tail = verb.exec(goal)?.[1]?.trim();
  if (!tail) return null;
  const quoted = /^(?:["“「『‘])([^"”」』’]+)["”」』’]/u.exec(tail);
  const cut = tail.split(/(?:[，,；;。]\s*(?:然后|并|读取|读回|核对|验证|驗證|不保存|不要保存|不发送|不要发送|禁止发送|只保存|最小化|全选|替换|read\b|verify\b|do not\b|without\b|then\b)|\s+(?:without sending|do not send|don't send|and verify)\b)/i)[0].trim();
  return (quoted?.[1] || cut).trim() || null;
}

function calculatorPlan(goal) {
  const symbols = goal.replace(/乘以|乘号|乘號|相乘|乘|×|\b(?:times|multiply)\b/gi, "*")
    .replace(/除以|除号|÷|\bdivided by\b/gi, "/").replace(/加上|加号|\bplus\b/gi, "+")
    .replace(/减去|减号|−|\bminus\b/gi, "-");
  const match = /(?<![\d.])(\d{1,8}(?:\.\d{1,4})?)[\s，,、]*(\*|\/|\+|-)[\s，,、]*(\d{1,8}(?:\.\d{1,4})?)(?![\d.])/u.exec(symbols);
  if (!match) return null;
  return { expression: match[1] + match[2] + match[3] + "=" };
}

function getPlan(intent, goal) {
  if (intent.bundleId === CALCULATOR) return calculatorPlan(goal);
  const text = extractText(goal, /(?:输入|輸入|键入|鍵入|填入|\btype\b|\benter\b|\binsert\b)\s*[:：]?\s*([\s\S]+)/i);
  if (!text || text.length > 500) return null;
  if (intent.bundleId === QQ) {
    return NO_SEND.test(goal) && !/[\u0000-\u001f\u007f]/.test(text) ? { text } : null;
  }
  const replace = extractText(goal, /(?:替换为|替换成|替換成|替換為|\breplace (?:it |the text )?with\b)\s*[:：]?\s*([\s\S]+)/i);
  return {
    text, ...(replace && replace.length <= 500 ? { replace } : {}),
    windowCycle: /最小化|\bminimize\b/i.test(goal) && /恢复|還原|还原|\brestore\b/i.test(goal),
    select: Boolean(replace) || /全选|全選|\bselect all\b/i.test(goal),
  };
}

function verifyCalculator(expression, returned) {
  const hit = /^(\d+(?:\.\d+)?)([*/+-])(\d+(?:\.\d+)?)=$/.exec(expression);
  if (!hit || typeof returned !== "string") return false;
  const [left, right] = [Number(hit[1]), Number(hit[3])];
  const result = { "*": () => left * right, "/": () => left / right, "+": () => left + right, "-": () => left - right }[hit[2]]();
  return Number.isFinite(result) && Math.abs(Number(returned) - result) <= Math.max(1e-10, Math.abs(result) * 1e-12);
}

function makeQueue(intent, plan) {
  const queue = [["open", {}]];
  if (intent.bundleId === CALCULATOR) {
    queue.push(["calculator_read", { preflight: true }]);
    for (const key of plan.expression) queue.push(["calculator_key", { key }]);
    queue.push(["calculator_read", {}]);
  } else if (intent.bundleId === TEXTEDIT) {
    queue.push(["new_document", {}], ["write_text", { text: plan.text, previous: "" }], ["read_text", { text: plan.text }]);
    if (plan.select) queue.push(["select_all", { text: plan.text }]);
    if (plan.replace) queue.push(["write_text", { text: plan.replace, previous: plan.text }], ["read_text", { text: plan.replace }]);
    if (plan.windowCycle) queue.push(["minimize", {}], ["restore", {}]);
  } else {
    queue.push(["qq_draft", { text: plan.text }], ["qq_read", { text: plan.text }]);
  }
  return queue;
}

function modelSchema(plan) {
  return {
    type: "function",
    function: {
      name: "plan_desktop_task",
      description: "Confirm the bounded current user goal. Supply the exact expression or literal text from the latest message. You cannot execute desktop actions or name a different application.",
      parameters: {
        type: "object", additionalProperties: false,
        properties: plan.expression ? { expression: { type: "string" } } : { text: { type: "string" } },
        required: plan.expression ? ["expression"] : ["text"],
      },
    },
  };
}

function createComputerTaskEngine({
  driver, isEnabled, permission, onScopeStart = () => {}, onScopeEnd = () => {},
  stream = streamReply, limits = DEFAULT_LIMITS,
}) {
  let active = null;

  async function run({ intent, goal, language, endpoint, model, apiKey, reasoningEffort, telemetry,
    signal, stop, requestConfirmation, onProgress = () => {} }) {
    const zh = /^zh/i.test(language || "");
    const app = zh ? intent.zh : intent.en;
    const plan = getPlan(intent, goal);
    const state = {
      id: randomUUID(), app, stage: "planning", actions: 0, observations: 0, modelRequests: 0,
      actionTarget: 0, elapsedMs: 0, log: [], reason: "",
    };
    let current;
    let beganAt;
    let planningMs = 0;
    let session;
    const progress = (stage) => {
      state.stage = stage;
      if (beganAt !== undefined) state.elapsedMs = planningMs + Math.round(performance.now() - beganAt);
      onProgress({ ...state, log: state.log.map((entry) => ({ ...entry })) });
    };
    const answer = (stage, text) => {
      progress(stage);
      return { stage, text, task: { ...state } };
    };
    if (!isEnabled()) return answer("failed", zh ? "请先在设置中启用电脑操作。" : "Enable Computer Use in Settings first.");
    if (!permission().accessibility) return answer("failed", zh ? "电脑操作需要 macOS 辅助功能授权。" : "Computer Use needs macOS Accessibility permission.");
    if (!plan) return answer("failed", zh
      ? "当前任务需要明确的算式或原样输入的文字。QQ 只处理已选会话中明确不发送的草稿。"
      : "Provide an explicit expression or literal text. QQ tasks require a selected draft editor and an explicit instruction to leave the text unsent.");
    if (active) return answer("paused", zh ? "上一任务仍在停止，请稍后重试。" : "The previous task is still stopping.");
    active = state.id;
    let scopeStarted = false;

    try {
      const queue = makeQueue(intent, plan);
      const reading = (name) => ["calculator_read", "read_text", "qq_read"].includes(name);
      state.actionTarget = queue.filter(([name]) => !reading(name)).length;
      onScopeStart(stop);
      scopeStarted = true;
      progress("planning");
      const dial = performance.now();
      const modelSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.min(20_000, limits.executionMs))]);
      try {
        if (limits.modelRequests > 0) {
          state.modelRequests++;
          const result = await stream({
            endpoint, model, apiKey, reasoningEffort, telemetry, signal: modelSignal,
            messages: [
              { role: "system", content: `Plan only the latest authorized goal for ${intent.en}. Call plan_desktop_task with the exact expression or text from this message. Never infer old tasks, send messages, or save files. The desktop runner independently checks all input and verifies results locally.` },
              { role: "user", content: goal },
            ],
            tools: [modelSchema(plan)],
          });
          const call = result?.toolCalls?.length === 1 ? result.toolCalls[0] : null;
          const args = call?.function?.name === "plan_desktop_task" ? JSON.parse(call.function.arguments) : null;
          state.modelPlan = args && (plan.expression ? args.expression === plan.expression : args.text === plan.text)
            ? "matched" : "local-exact-plan";
        }
      } catch {
        signal.throwIfAborted();
        state.modelPlan = "local-exact-plan";
      }
      planningMs = Math.round(performance.now() - dial);
      state.elapsedMs = planningMs;
      if (planningMs >= limits.executionMs) return answer("paused", zh ? "任务在执行前已达到时间预算。" : "Planning used the execution time budget.");
      const preview = plan.expression || [plan.text, plan.replace].filter(Boolean).join(" → ");
      const approval = {
        action: "computer_use", clientLabel: app,
        message: zh
          ? `${plan.expression ? "在计算器上执行并回读：" : intent.bundleId === QQ ? "在当前已选测试会话的空输入框填写草稿：" : "仅在本任务新建的未保存文稿中操作："}\n${preview}\n使用 ${new URL(endpoint).host} 规划。本任务只在本机验证界面内容。授权随任务结束或停止失效。`
          : `${plan.expression ? "Operate Calculator and read its display:" : intent.bundleId === QQ ? "Fill the focused empty draft editor in the selected test conversation:" : "Work only in the new unsaved TextEdit document:"}\n${preview}\nModel planning uses ${new URL(endpoint).host}. Desktop evidence stays local. Authorization ends with this task or when stopped.`,
      };
      if (plan.expression) approval.message += zh ? "\n若计算器已有内容，会先清零。" : "\nThe calculator display will be cleared if needed.";
      if (intent.bundleId === QQ) approval.message += zh ? "\n草稿不会发送。" : "\nThe draft will remain unsent.";
      if (plan.windowCycle) approval.message += zh ? "\n会最小化并恢复此窗口。" : "\nThe new window will be minimized and restored.";
      if (intent.bundleId === TEXTEDIT) approval.message += zh ? "\n新建时可能短暂切到前台，并关闭阻挡新建的打开文件面板。" : "\nCreating the document may briefly bring TextEdit forward and dismiss an open-file panel that blocks it.";
      progress("awaiting-authorization");
      const accepted = await requestConfirmation(approval, AbortSignal.any([signal, AbortSignal.timeout(limits.confirmationMs)]));
      signal.throwIfAborted();
      if (!accepted || !isEnabled()) return answer("cancelled", zh ? "任务未获授权，已停止。" : "The task stopped before any authorized action.");
      beganAt = performance.now();
      const runSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, limits.executionMs - planningMs))]);
      session = await driver.begin({ taskId: state.id, bundleId: intent.bundleId, signal: runSignal });
      let value;
      for (let index = 0; index < queue.length; index++) {
        const [name, args] = queue[index];
        runSignal.throwIfAborted();
        current = name;
        if (!isEnabled()) throw Object.assign(new Error("Computer Use was disabled."), { code: "disabled" });
        const observation = reading(name);
        if (observation ? state.observations >= limits.observations : state.actions >= limits.actions) {
          throw Object.assign(new Error("The task reached its execution budget."), { code: "budget" });
        }
        progress(observation ? "verifying" : "executing");
        const result = await session.run(name, args, runSignal);
        if (result.status === "error") throw Object.assign(new Error(result.error), { code: result.code });
        runSignal.throwIfAborted();
        if (observation) state.observations++;
        else state.actions++;
        state.log.push({ action: LOCAL_LABELS[name][zh ? 0 : 1], verification: result.verification || "observed" });
        if (typeof result.value === "string") value = result.value;
        if (name === "calculator_read" && args.preflight && value !== "0") {
          queue.splice(index + 1, 0, ["calculator_key", { key: "clear" }], ["calculator_read", { reset: true }]);
          state.actionTarget++;
        }
        if (args.reset && value !== "0") throw Object.assign(new Error("Calculator did not reset to zero."), { code: "reset_unverified" });
      }

      state.foregroundUsed = session.foregroundUsed?.() === true;
      if (plan.expression && !verifyCalculator(plan.expression, value)) {
        throw Object.assign(new Error("The observed Calculator display did not verify the requested operation."), { code: "calculator_unverified" });
      }
      if (!plan.expression && value !== (plan.replace || plan.text)) {
        throw Object.assign(new Error("The final text was not verified in the target editor."), { code: "text_unverified" });
      }
      const output = plan.expression
        ? (zh ? `已在计算器上执行并读取结果：**${value}**。` : `Calculator's verified display reads **${value}**.`)
        : intent.bundleId === QQ
          ? (zh ? `已在当前 QQ 会话填入并核对草稿：${value}。草稿未发送。` : `Verified the unsent draft in the selected QQ conversation: ${value}`)
          : (zh ? `已在 TextEdit 新建未保存文稿并核对：${value}。` : `Verified the new unsaved TextEdit document: ${value}`);
      return answer("verified", output);
    } catch (error) {
      state.reason = signal.aborted ? "stopped" : error.code || (error.name === "TimeoutError" ? "budget" : "driver_error");
      if (current) state.log.push({ action: LOCAL_LABELS[current][zh ? 0 : 1], verification: state.reason });
      const stage = signal.aborted ? "cancelled"
        : ["focus_changed", "editor_changed", "window_changed", "budget", "disabled"].includes(state.reason) ? "paused"
          : state.actions ? "partial" : "failed";
      // Only emit our own normalized error vocabulary, never raw SDK exceptions, paths, or UI data.
      const reason = REASONS[state.reason]?.[zh ? 0 : 1] || (zh ? "驱动无法验证当前步骤。" : "The driver could not verify the current step.");
      return answer(stage, zh ? `任务尚未完成。已完成 ${state.actions}/${state.actionTarget} 个动作。${reason}`
        : `Task incomplete. Completed ${state.actions}/${state.actionTarget} actions. ${reason}`);
    } finally {
      try { await session?.close(); } catch {}
      if (scopeStarted) onScopeEnd(stop);
      active = null;
    }
  }
  return { run, resolve: resolveTaskIntent };
}

const REASONS = {
  stopped: ["任务已停止。", "The task was stopped."],
  budget: ["达到执行预算。", "The execution budget was reached."],
  focus_changed: ["前台窗口或焦点已改变。", "Foreground app or focus changed."],
  window_changed: ["目标窗口已改变。", "The target window changed."],
  editor_changed: ["目标编辑器已改变。", "The target editor changed."],
  draft_not_empty: ["目标输入框已有草稿。", "The target editor already contains a draft."],
  qq_not_ready: ["请确认当前测试会话的空输入框有焦点。", "Focus the empty editor in the selected test conversation."],
  qq_editor_missing: ["未找到已选测试会话中的编辑器。", "No focused editor was identified in the selected test conversation."],
  calculator_unverified: ["计算器显示未证实请求结果。", "The Calculator display did not verify the requested result."],
  new_document_unverified: ["未能确认新文稿已创建。", "A newly created document could not be verified."],
  modal_blocked: ["打开文件面板缺少可确认的新建按钮。", "The open-file panel has no uniquely identified New Document button."],
  action_uncertain: ["输入结果不确定，已停止后续操作。", "Input was uncertain, so the remaining actions were stopped."],
};

module.exports = { createComputerTaskEngine, resolveTaskIntent };
