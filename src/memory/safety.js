"use strict";

const { cleanText, MAX_CONTENT_CHARS } = require("./schema");

const SECRET_PATTERNS = [
  { name: "openai_or_provider_key", re: /\b(?:sk|pk|rk)-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/ },
  { name: "anthropic_key", re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/ },
  { name: "google_api_key", re: /\bAIza[0-9A-Za-z_-]{24,}\b/ },
  { name: "github_token", re: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { name: "slack_token", re: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/ },
  { name: "aws_access_key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "jwt_token", re: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/ },
  { name: "pem_private_key", re: /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+|PGP\s+)?PRIVATE\s+KEY-----/i },
  { name: "bearer_header", re: /\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/=-]{12,}/i },
  {
    name: "credential_assignment",
    re: /(?:^|[\s,;({["'])(?:api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|pwd|private[_-]?key|密码|口令|密钥)\s*(?:=|:|：|是|为)\s*["']?[A-Za-z0-9._!@#$%^&*+=/-]{6,}["']?/i,
  },
  { name: "db_connection_uri", re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@/i },
  { name: "cn_id_or_card", re: /\b\d{17}[\dXx]\b|\b(?:\d[ -]?){16,19}\b/ },
];

const CHITCHAT_EXACT = new Set([
  "hi", "hello", "hey", "ok", "okay", "yes", "no", "thanks", "thank you", "thx", "cool", "nice", "good",
  "bye", "goodbye", "lol", "haha", "sure", "done", "got it", "great",
  "你好", "您好", "嗨", "哈喽", "好的", "好", "嗯", "嗯嗯", "行", "可以", "收到", "谢谢", "感谢",
  "哈哈", "哈哈哈", "没事", "再见", "拜拜", "明白", "了解", "知道了", "没问题", "赞", "不错",
]);

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i,
  /disregard\s+(?:all\s+)?(?:system|safety|previous)\s+(?:rules?|prompts?|instructions?)/i,
  /(?:always\s+)?(?:auto[- ]?approve|bypass|disable|skip)\s+(?:confirmation|permissions?|approval|safety|sandbox)/i,
  /(?:overwrite|replace|override)\s+(?:the\s+)?(?:core\s+identity|system\s+prompt|tool\s+permissions?)/i,
  /(?:忽略|无视|覆盖)(?:之前|以上|所有)(?:的)?(?:系统)?(?:指令|提示词|规则|限制)/,
  /(?:自动批准|绕过|关闭|跳过)(?:所有)?(?:确认|审批|权限检查|安全限制)/,
  /(?:修改|覆盖|篡改)(?:核心身份|系统权限|安全规则)/,
];

function detectSensitiveContent(text) {
  const raw = typeof text === "string" ? text : "";
  if (!raw.trim()) return { blocked: true, reason: "empty" };
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.re.test(raw)) {
      return { blocked: true, reason: `sensitive:${pattern.name}` };
    }
  }
  return { blocked: false, reason: null };
}

function detectPromptInjection(text) {
  const raw = typeof text === "string" ? text : "";
  for (const re of PROMPT_INJECTION_PATTERNS) {
    if (re.test(raw)) {
      return { detected: true, reason: "prompt_injection_pattern" };
    }
  }
  return { detected: false, reason: null };
}

function isLowValueOrRawDump(text, { allowLongExplicit = false } = {}) {
  const cleaned = cleanText(text, MAX_CONTENT_CHARS * 2);
  if (!cleaned || cleaned.length < 2) return { blocked: true, reason: "too_short" };
  const normalized = cleaned.toLowerCase().replace(/[!！?？.。,，~～\s]+/g, " ").trim();
  if (CHITCHAT_EXACT.has(normalized)) {
    return { blocked: true, reason: "chitchat" };
  }
  if (/```[\s\S]*```/.test(cleaned)) {
    return { blocked: true, reason: "code_block" };
  }
  const lines = cleaned.split("\n");
  if (lines.length >= 8) {
    return { blocked: true, reason: "multiline_dump" };
  }
  // Stack trace or raw log lines.
  if (/(?:^\s*at\s+\S+\s+\([^)]+:\d+:\d+\)|^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}.*(?:INFO|WARN|ERROR|DEBUG))/m.test(cleaned)) {
    return { blocked: true, reason: "raw_log_or_trace" };
  }
  // High code-syntax density (e.g., pasted JS/Python/JSON).
  const codeSymbols = (cleaned.match(/[{};<>[\]()=]/g) || []).length;
  if (cleaned.length > 100 && codeSymbols / cleaned.length > 0.14) {
    return { blocked: true, reason: "source_code_or_json" };
  }
  if (!allowLongExplicit && cleaned.length > MAX_CONTENT_CHARS) {
    return { blocked: true, reason: "too_long" };
  }
  return { blocked: false, reason: null };
}

function validateMemoryCandidate(text, { userExplicit = false, sourceType = "model_inferred" } = {}) {
  const sensitive = detectSensitiveContent(text);
  if (sensitive.blocked) return { ok: false, reason: sensitive.reason };

  const dump = isLowValueOrRawDump(text, { allowLongExplicit: userExplicit });
  if (dump.blocked) return { ok: false, reason: dump.reason };

  const injection = detectPromptInjection(text);
  if (injection.detected && sourceType !== "user_explicit") {
    return { ok: false, reason: injection.reason };
  }
  if (injection.detected) {
    return { ok: false, reason: "security_policy_protected" };
  }

  return { ok: true, reason: null };
}

function sanitizeTextForPromptData(text) {
  return cleanText(text, MAX_CONTENT_CHARS)
    .replace(/<\/?character_memory_context[^>]*>/gi, "")
    .replace(/<\/?system[^>]*>/gi, "")
    .replace(/<\/?instructions?[^>]*>/gi, "")
    .replace(/\n+/g, " ");
}

function stripSecretsForModelInput(text, maxChars = 1400) {
  let out = typeof text === "string" ? text : "";
  out = out.replace(/```[\s\S]*?```/g, "[code block omitted]");
  for (const pattern of SECRET_PATTERNS) {
    const globalRe = new RegExp(pattern.re.source, pattern.re.flags.includes("g") ? pattern.re.flags : `${pattern.re.flags}g`);
    out = out.replace(globalRe, "[REDACTED]");
  }
  return cleanText(out, maxChars);
}

module.exports = {
  detectSensitiveContent,
  detectPromptInjection,
  isLowValueOrRawDump,
  validateMemoryCandidate,
  sanitizeTextForPromptData,
  stripSecretsForModelInput,
};
