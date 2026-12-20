"use strict";

const { resolveCapabilities, requestParameters, EFFORTS } = require("./model-capabilities");
const { chatUsage } = require("./telemetry/chat-usage");

const MAX_REPLY_LENGTH = 256 * 1024;
const MAX_EVENT_LENGTH = 2 * 1024 * 1024;
const MAX_TOOL_ARGS_LENGTH = 64 * 1024;
const MAX_REASONING_LENGTH = 1024 * 1024;
const REPLY_CONTROL_PREFIXES = ["Recorded tool results from this turn (historical):", "<｜｜DSML｜｜", "</｜｜DSML｜｜"];

function replyControlStart(text) {
  return REPLY_CONTROL_PREFIXES.reduce((end, prefix) => {
    const at = text.indexOf(prefix);
    return at < 0 ? end : Math.min(end, at);
  }, Infinity);
}

function answerText(text) {
  const end = replyControlStart(text);
  return Number.isFinite(end) ? text.slice(0, end).trimEnd() : text;
}

class ChatError extends Error {
  constructor(message, options = {}) {
    super(message);
    if (options.code) this.code = options.code;
    if (options.httpStatus) this.httpStatus = options.httpStatus;
  }
}

function parseEndpoint(value) {
  let url;
  try { url = new URL(value); } catch {}
  const loopback = url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
      || url.username || url.password || url.search || url.hash) {
    throw new ChatError("Use an HTTPS Base URL, or HTTP for a local model on localhost. Omit credentials, queries and fragments.");
  }
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/chat/completions") ? path : path + "/chat/completions";
  return url.href;
}

// Decode SSE across arbitrary byte and line boundaries. Empty lines commit an event.
async function* readEvents(body) {
  const decoder = new TextDecoder();
  let buffer = "";
  let data = [];
  let eventLength = 0;
  function addData(line) {
    eventLength += line.length;
    if (eventLength > MAX_EVENT_LENGTH) throw new ChatError("The model returned an oversized stream event.");
    data.push(line.slice(5).replace(/^ /, ""));
  }
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let start = 0;
    for (let end = 0; end < buffer.length; end++) {
      const char = buffer[end];
      if (char !== "\n" && char !== "\r") continue;
      if (char === "\r" && end === buffer.length - 1) break;
      const line = buffer.slice(start, end);
      if (char === "\r" && buffer[end + 1] === "\n") end++;
      start = end + 1;
      if (line === "" && data.length) {
        yield data.join("\n");
        data = [];
        eventLength = 0;
      } else if (line.startsWith("data:")) {
        addData(line);
      }
    }
    buffer = buffer.slice(start);
    if (buffer.length > MAX_EVENT_LENGTH) throw new ChatError("The model returned an oversized stream event.");
  }
  // Some compatible servers omit the final blank line.
  buffer += decoder.decode();
  const lastLine = buffer.replace(/\r$/, "");
  if (lastLine.startsWith("data:")) addData(lastLine);
  if (data.length) yield data.join("\n");
}

function finalizeToolCalls(byIndex) {
  return Array.from(byIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, item]) => ({
      id: item.id || `call_${index}`,
      type: "function",
      function: {
        name: item.name || "",
        arguments: item.arguments || "{}",
      },
    }))
    .filter((item) => item.function.name);
}

function publishTelemetry(observer, method, ...args) {
  try { return observer?.[method]?.(...args); } catch { return undefined; }
}

function visibleText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(part => (part?.type === "text" || part?.type === "output_text") && typeof part.text === "string")
    .map(part => part.text).join("");
}

async function readRejection(response) {
  if (!response.body) return false;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length <= 16_384) {
      const { done, value } = await reader.read();
      if (done) {
        const { error } = JSON.parse(text + decoder.decode());
        return error;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {} finally {
    await reader.cancel().catch(() => {});
  }
  return false;
}

function checkReportedLimit(detail) {
  if (!detail) return;
  const { quotaRejection, resourceFault } = require("./resource-fault");
  const resourceCode = quotaRejection(detail) ? "QUOTA_EXHAUSTED" : resourceFault({ code: detail.code });
  if (resourceCode) {
    // A response already started. Classify it, but never mark it safe to replay.
    throw Object.assign(new ChatError("The model reported a resource error."), { resourceCode });
  }
}

async function streamReply(options) {
  const host = typeof options.endpoint === "string" ? new URL(options.endpoint, "https://unknown.invalid").hostname : "";
  const cap = options.capabilities ?? resolveCapabilities(options);
  const includeUsage = Boolean(options.telemetry && host === "api.openai.com" && cap.streaming !== false);
  async function attempt(withUsage, retry) {
    const observer = publishTelemetry(options.telemetry, "start", { retry });
    const run = { requestedModel: options.model, reportedModel: null, protocol: cap.protocol, provider: cap.provider,
      requestedEffort: options.reasoningEffort || null, effortSource: options.effortSource || (options.reasoningEffort ? "request" : "provider"),
      sentEffort: null, confirmedEffort: null, providerDefault: cap.defaultLevel, mapping: cap.mapping,
      capabilitySource: cap.source, usage: null, error: null, startedAt: Date.now() };
    const aborted = () => {
      run.endedAt = Date.now();
      run.error = options.signal.reason?.name === "TimeoutError" ? "TIMEOUT" : "CANCELLED";
      try { options.onRun?.({ ...run }); } catch {}
    };
    options.signal?.addEventListener("abort", aborted, { once: true });
    try {
      const result = await requestReply(options, observer, { withUsage, cap, run });
      publishTelemetry(observer, "finish", "completed");
      return options.onRun ? { ...result, apiRun: run } : result;
    } catch (error) {
      const cancelled = options.signal?.aborted && options.signal.reason?.name !== "TimeoutError";
      publishTelemetry(observer, "finish", cancelled ? "cancelled" : "failed");
      run.error = cancelled ? "CANCELLED" : error.httpStatus ? "HTTP_" + error.httpStatus
        : error instanceof ChatError ? error.code || "INVALID_RESPONSE" : "REQUEST_FAILED";
      throw error;
    } finally {
      run.endedAt = Date.now();
      options.signal?.removeEventListener("abort", aborted);
      if (!options.signal?.aborted) { try { options.onRun?.(run); } catch {} }
    }
  }
  try {
    return await attempt(includeUsage, options.telemetryRetry);
  } catch (error) {
    if (!includeUsage || options.allowUsageRetry === false || error.code !== "USAGE_OPTION_UNSUPPORTED" || options.signal?.aborted) throw error;
    return attempt(false, true);
  }
}

async function requestReply({ endpoint, model, reasoningEffort, apiKey, messages, tools, toolChoice, maxOutputTokens, signal, onDelta, onReasoning, onToolCallDelta, onRequest }, telemetry, { withUsage, cap, run }) {
  const deepseek = cap.mapping === "deepseek";
  let parameters;
  try { parameters = requestParameters(cap, reasoningEffort, maxOutputTokens); }
  catch { throw new ChatError("Unsupported model parameters.", { code: "MODEL_PARAMETERS_UNSUPPORTED" }); }
  function metadata(frame) {
    const reported = frame?.model;
    if (typeof reported === "string" && /^[\w.\-:/ ]{1,160}$/.test(reported)
        && !(apiKey && reported.includes(apiKey)) && !/sk-|Bearer |ghp_/i.test(reported)) run.reportedModel = reported;
    const echoed = frame?.reasoning_effort;
    if (echoed && EFFORTS.has(echoed)) run.confirmedEffort = echoed;
    if (frame?.thinking?.type === "disabled" && deepseek) run.confirmedEffort = "none";
    run.usage = chatUsage(frame?.usage) ?? run.usage;
    publishTelemetry(telemetry, "usage", frame?.usage, run.reportedModel);
  }
  const hasTools = Array.isArray(tools) && tools.length > 0;
  if (hasTools && cap.tools === false) throw new ChatError("Tools disabled for this model.", { code: "TOOLS_UNSUPPORTED" });
  if (cap.vision === false && messages.some(m => Array.isArray(m.content) && m.content.some(part => part?.type === "image_url"))) {
    throw new ChatError("Image input disabled for this model.", { code: "IMAGE_INPUT_REJECTED" });
  }
  const payload = {
    model,
    messages,
    stream: cap.streaming !== false,
    ...(withUsage ? { stream_options: { include_usage: true } } : {}),
    ...parameters,
    ...(hasTools ? { tools, tool_choice: toolChoice || "auto" } : {}),
  };
  run.sentModel = payload.model;
  run.sentEffort = payload.thinking?.type === "disabled" ? "none" : payload.reasoning_effort ?? null;
  run.thinking = payload.thinking?.type ?? null;
  run.streaming = payload.stream;
  try { onRequest?.(payload); } catch {}
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream, application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    if ([401, 402, 403, 429].includes(response.status)) {
      const { quotaRejection, retryTime, resourceFault } = require("./resource-fault");
      const status = response.status;
      const detail = await readRejection(response);
      const err = new ChatError("The model endpoint returned HTTP " + status, { httpStatus: status });
      err.resourceCode = status === 429 && quotaRejection(detail) ? "QUOTA_EXHAUSTED" : resourceFault(err);
      err.retryAt = retryTime(response.headers?.get?.("retry-after"));
      err.rejectedBeforeStream = true;
      throw err;
    }
    // Only retry a pre-stream rejection that explicitly names the optional field.
    if (withUsage && (response.status === 400 || response.status === 422)) {
      if (/^(stream_options(?:\.include_usage)?|include_usage)$/.test((await readRejection(response))?.param || "")) {
        throw new ChatError("The endpoint rejected streaming usage.", { code: "USAGE_OPTION_UNSUPPORTED" });
      }
    } else {
      await response.body?.cancel();
    }
    if ([400, 415, 422].includes(response.status) && messages.some((message) =>
      Array.isArray(message.content) && message.content.some((part) => part?.type === "image_url")
    )) {
      throw new ChatError("The model endpoint rejected the image request. Check image input support in the model profile.", { code: "IMAGE_INPUT_REJECTED" });
    }
    if (hasTools && (response.status === 400 || response.status === 422 || response.status === 501)) {
      throw new ChatError(
        `The model endpoint returned HTTP ${response.status} when tool calling was enabled.`,
        { code: "TOOLS_UNSUPPORTED", httpStatus: response.status }
      );
    }
    throw new ChatError(`The model endpoint returned HTTP ${response.status}. Check your connection settings.`, {
      httpStatus: response.status,
    });
  }
  if (!response.body) throw new ChatError("The model returned an empty response.");
  let replyText = "";
  let replyLength = 0;
  let pendingText = "";
  let suppressControlTail = false;
  let finishReason = null;
  let reasoningContent = "";
  let reportedReasoning = false;
  let reportedToolCallDelta = false;
  const toolCallsByIndex = new Map();

  function publishText(value, streaming) {
    if (!value) return;
    replyText += value;
    if (typeof onDelta === "function") onDelta(value);
    publishTelemetry(telemetry, "output", { text: value, streaming });
  }

  function append(content, streaming) {
    const value = visibleText(content);
    if (!value) return;
    replyLength += value.length;
    if (replyLength > MAX_REPLY_LENGTH) throw new ChatError("The reply exceeded the chat length limit.");
    if (suppressControlTail) return;
    const text = pendingText + value;
    const end = replyControlStart(text);
    if (Number.isFinite(end)) {
      suppressControlTail = true;
      pendingText = "";
      publishText(text.slice(0, end).trimEnd(), streaming);
      return;
    }
    // Hold only a possible control prefix across provider chunks.
    let hold = 0;
    for (const prefix of REPLY_CONTROL_PREFIXES) {
      for (let length = Math.min(text.length, prefix.length - 1); length > hold; length--) {
        if (!text.endsWith(prefix.slice(0, length))) continue;
        hold = length;
        break;
      }
    }
    pendingText = hold ? text.slice(-hold) : "";
    publishText(text.slice(0, text.length - hold), streaming);
  }

  function handleReasoning(part) {
    if (typeof part !== "string" || !part) return;
    if (!reportedReasoning) {
      reportedReasoning = true;
      onReasoning?.();
    }
    // DeepSeek requires its own reasoning field back for additional requests
    // in a tool turn. Keep it here only, away from UI, history and telemetry.
    if (!deepseek || !hasTools) return;
    if (reasoningContent.length + part.length > MAX_REASONING_LENGTH) {
      throw new ChatError("The model returned oversized reasoning for a tool round.");
    }
    reasoningContent += part;
  }

  function mergeToolCallDelta(delta) {
    if (!delta || typeof delta !== "object") return;
    const known = typeof delta.id === "string" && delta.id
      ? [...toolCallsByIndex].find(([, item]) => item.id === delta.id)?.[0]
      : undefined;
    const index = Number.isInteger(delta.index) ? delta.index
      : known ?? (delta.id || !toolCallsByIndex.size ? toolCallsByIndex.size
        : toolCallsByIndex.size === 1 ? toolCallsByIndex.keys().next().value : -1);
    if (index < 0 || index >= 32 || (known !== undefined && known !== index)) throw new ChatError("The model returned an ambiguous tool call index.");
    let entry = toolCallsByIndex.get(index);
    if (!entry) {
      entry = { id: "", name: "", arguments: "" };
      toolCallsByIndex.set(index, entry);
    }
    if (typeof delta.id === "string" && delta.id) {
      if (entry.id && entry.id !== delta.id) throw new ChatError("The model changed the ID of a streaming tool call.");
      entry.id = delta.id;
    }
    const fn = delta.function;
    if (fn && typeof fn === "object") {
      if (typeof fn.name === "string" && fn.name) entry.name += fn.name;
      if (typeof fn.arguments === "string" && fn.arguments) {
        if (entry.arguments.length + fn.arguments.length > MAX_TOOL_ARGS_LENGTH) {
          throw new ChatError("The model returned oversized tool arguments.");
        }
        entry.arguments += fn.arguments;
      }
    }
  }

  if (response.headers.get("content-type")?.includes("application/json")) {
    const decoder = new TextDecoder();
    let json = "";
    for await (const chunk of response.body) {
      json += decoder.decode(chunk, { stream: true });
      if (json.length > MAX_EVENT_LENGTH) throw new ChatError("The model returned an oversized response.");
    }
    let result;
    try { result = JSON.parse(json + decoder.decode()); } catch {
      throw new ChatError("The model returned invalid JSON.");
    }
    checkReportedLimit(result?.error);
    const choice = result?.choices?.[0];
    finishReason = choice?.finish_reason ?? null;
    metadata(result);
    handleReasoning(choice?.message?.reasoning_content);
    append(choice?.message?.content, false);
    if (Array.isArray(choice?.message?.tool_calls)) {
      if (choice.message.tool_calls.some(tc => tc?.function?.name)) {
        publishTelemetry(telemetry, "output", { tool: true, streaming: false });
      }
      choice.message.tool_calls.forEach((tc, idx) => mergeToolCallDelta({ ...tc, index: idx }));
    }
  } else {
    let completed = false;
    for await (const data of readEvents(response.body)) {
      if (data.trim() === "[DONE]") {
        completed = true;
        break;
      }
      let event;
      try { event = JSON.parse(data); } catch {
        throw new ChatError("The model returned an invalid stream event.");
      }
      if (event?.error) {
        checkReportedLimit(event.error);
        if (hasTools && !replyLength && !toolCallsByIndex.size
          && /tool|function/i.test(String(event.error?.message || event.error || ""))) {
          throw new ChatError("This model does not support tool calling.", { code: "TOOLS_UNSUPPORTED" });
        }
        throw new ChatError("The model reported a generation error.");
      }
      const choices = event?.choices;
      const choice = Array.isArray(choices) ? choices.find(item => item?.index === 0) || choices[0] : null;
      metadata(event);
      handleReasoning(choice?.delta?.reasoning_content ?? choice?.delta?.reasoning);
      append(choice?.delta?.content ?? choice?.text, true);
      // A compatible server can send the complete message in the final SSE
      // frame. This is a visible reply but supplies no streaming rate samples.
      if (choice?.message) {
        if (!reportedReasoning) handleReasoning(choice.message.reasoning_content);
        if (!replyLength) append(choice.message.content, false);
        if (!toolCallsByIndex.size && Array.isArray(choice.message.tool_calls)) {
          choice.message.tool_calls.forEach((call, index) => mergeToolCallDelta({ ...call, index }));
        }
      }
      if (Array.isArray(choice?.delta?.tool_calls)) {
        if (choice.delta.tool_calls.some(tc => tc?.function?.name || tc?.function?.arguments)) {
          publishTelemetry(telemetry, "output", { tool: true, streaming: true });
          if (!reportedToolCallDelta) {
            reportedToolCallDelta = true;
            try { onToolCallDelta?.(); } catch {}
          }
        }
        for (const tc of choice.delta.tool_calls) mergeToolCallDelta(tc);
      }
      if (choice?.finish_reason != null) {
        finishReason = choice.finish_reason;
        completed = true;
      }
    }
    if (!completed) throw new ChatError("The connection closed before the model finished.");
  }

  const toolCalls = finalizeToolCalls(toolCallsByIndex);
  publishText(pendingText, !response.headers.get("content-type")?.includes("application/json"));
  if (!replyText.trim() && !toolCalls.length) throw new ChatError("The model returned no text.");
  return { content: replyText, toolCalls, finishReason,
    ...(toolCalls.length && reasoningContent ? { reasoningContent } : {}) };
}

module.exports = { ChatError, parseEndpoint, streamReply, answerText, readEvents };
