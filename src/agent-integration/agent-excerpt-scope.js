"use strict";

const PROMPT = /(?:原始|原本|最初|原先|原来的|用户的|使用者的|它收到的)(?:提示词|提示詞|指令|请求|請求|消息|訊息)|(?:original|initial|user(?:'s)?)\s+(?:prompt|instructions?|request|message)\b/i;
const HISTORY = /(?:完整|全部|整段|整个|整個|之前的|前面的|先前的|历史|歷史|相关|相關)(?:历史|歷史)?(?:对话|對話|会话|會話|聊天|转录|轉錄|上下文|消息|訊息)|(?:对话|對話|会话|會話|聊天)(?:历史|歷史)|(?:whole|full|entire|complete)\s+(?:chat|conversation|transcript)|(?:chat|conversation)\s+history|(?:prior|earlier|previous|historical)\s+(?:conversation|chat|messages|context|turns)\b/i;
const ANSWER = /回答|回复|回覆|工作报告|工作報告|\b(?:answer|reply|response|work report)\b/i;
const NEGATIVE = /不要|不必|不用|不想|别|別|无需|無需|禁止|忽略|排除|跳过|跳過|except|without|omit|exclude|ignore|\b(?:not|never|don['’]t|do not|no)\b/i;
const OPEN_ZH = /^(?:(?:请|請|也|再|同时|同時|顺便|順便|帮我|幫我)\s*)*(?:(?:给我|給我|让我|讓我|我想|我要|我需要|把)\s*)?(?:(?:看一下|看一看|看看|看|查看|回看|读取|讀取|展示|显示|顯示|提供|列出|贴出|貼出|引用|转述|轉述|告诉我|告訴我)\s*)?(?:(?:一下|下|这轮的|這輪的|这一轮的|這一輪的|刚才的|剛才的|它的|那轮的|该回合的|該回合的)\s*)*/u;
const OPEN_EN = /^(?:(?:please|also)\s+)*(?:(?:(?:show|read|display|quote|print|provide|paste|repeat|retrieve)(?:\s+(?:me|us))?|(?:can|could|may) (?:you|i) (?:see|read|show|quote)(?: me)?|what (?:was|were|is|are))\s+)(?:(?:the|its|their|that turn's|this turn's)\s+)?/i;
const ASK_ZH = /是什么|是什麼|有哪些|是什么内容|是什麼內容|内容是|內容是|怎么写|怎麼寫/u;

// Only a current, affirmative request for the source text can expand an excerpt.
function transcriptExcerptScope(request) {
  const clauses = String(request || "").normalize("NFKC").replace(/```[\s\S]*?```|^>.*$/gm, "")
    .split(/[，,。！？?!；;\n]+/u).map(clause => clause.trim());
  const excludesSource = clauses.some(clause => NEGATIVE.test(clause) && (PROMPT.test(clause) || HISTORY.test(clause)));
  if (excludesSource) return "answer";
  const subjects = clauses.filter(clause => !NEGATIVE.test(clause)).flatMap(clause => {
    const lead = OPEN_EN.exec(clause) || OPEN_ZH.exec(clause);
    if (!lead?.[0] && !ASK_ZH.test(clause) && PROMPT.exec(clause)?.[0] !== clause && HISTORY.exec(clause)?.[0] !== clause) return [];
    const subject = clause.slice(lead?.[0].length || 0).replace(/^[「『“]+/u, "");
    return [subject];
  });
  const startsWith = (pattern, text) => text.search(pattern) === 0;
  if (subjects.some(subject => startsWith(HISTORY, subject))) return "both";
  if (!subjects.some(subject => startsWith(PROMPT, subject))) return "answer";
  const asksAlsoForAnswer = subjects.some(subject => startsWith(ANSWER, subject) || subject
    .split(/和|与|與|以及|\band\b/i).slice(1)
    .some(part => startsWith(ANSWER, part.trim().replace(/^(?:它的|最终|最終|the\s+|final\s+)*/i, ""))));
  return asksAlsoForAnswer ? "both" : "prompt";
}

module.exports = { transcriptExcerptScope };
