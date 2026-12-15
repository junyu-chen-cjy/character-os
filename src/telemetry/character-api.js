"use strict";

const { randomUUID } = require("node:crypto");
const { count, fingerprint, label, projectFromPath, estimateVisibleTokens, sourceMetric } = require("./core");
const { streamReply } = require("../chat-provider");

const { chatUsage } = require("./chat-usage");

function createCharacterObserver(telemetry, { sessionId, project, model, effort, retry: userRetry = false }) {
  const meta = { sessionId: fingerprint("character", sessionId), model, effort,
    ...projectFromPath(project), agent: "character", client: "character-os" };

  return {
    start({ retry = false } = {}) {
      const id = fingerprint("character-request", randomUUID());
      const startedAt = Date.now();
      const clockStart = performance.now();
      const currentTime = () => startedAt + Math.round(performance.now() - clockStart);
      let firstOutputAt = null;
      let firstVisibleAt = null;
      let lastVisibleAt = null;
      const visibleWindows = [];
      let visibleWindow = null;
      let visibleTokens = 0;
      let tokens = null;
      let resolvedMeta = meta;
      telemetry.session(meta, startedAt, { active: true, resetStream: true, generationPhase: "waiting" });

      function output({ text, streaming, tool } = {}) {
        if (!text && !tool) return;
        const at = currentTime();
        if (firstOutputAt === null) {
          firstOutputAt = at;
          telemetry.session(resolvedMeta, at, { ttft: sourceMetric(at - startedAt, "character-stream", at,
            streaming ? "first-model-output" : "first-response-output") });
        }
        if (tool && !text) visibleWindow = null;
        if (streaming && text) {
          const estimated = estimateVisibleTokens(text);
          firstVisibleAt ??= at;
          if (visibleWindow && at - lastVisibleAt <= 1_000) visibleWindow[1] = at;
          else {
            visibleWindow = visibleWindows.length < 64 ? [at, at] : null;
            if (visibleWindow) visibleWindows.push(visibleWindow);
          }
          lastVisibleAt = at;
          visibleTokens += estimated;
          telemetry.session(resolvedMeta, at, { generationPhase: "generating", silent: true });
          telemetry.visible(resolvedMeta, at, estimated, "character-visible-stream");
        }
      }

      return {
        output,
        usage(usage, reportedModel) {
          const actualModel = label(reportedModel);
          if (actualModel) resolvedMeta = { ...meta, model: actualModel };
          tokens = chatUsage(usage) ?? tokens;
        },
        finish(outcome) {
          const endedAt = currentTime();
          const ttftMs = firstOutputAt === null ? null : count(firstOutputAt - startedAt);
          telemetry.session(resolvedMeta, endedAt, { active: false, generationPhase: "idle",
            ...(tokens ? { usage: sourceMetric(tokens, "character-api", endedAt, "request") } : {}) });
          telemetry.record({ ...resolvedMeta, id, at: endedAt, tokens: tokens ?? undefined, startedAt,
            endedAt, firstOutputAt, ttftMs, outcome, retry: retry || userRetry,
            source: tokens ? "character-api" : "character-stream", scope: "request" });
          if (outcome === "completed" && visibleTokens > 0 && lastVisibleAt > firstVisibleAt) {
            telemetry.record({ ...resolvedMeta, id, kind: "generation", at: endedAt,
              source: "character-visible-stream", ttftMs,
              metrics: { visible: { tokens: visibleTokens, durationMs: lastVisibleAt - firstVisibleAt,
                accuracy: "estimated", windows: visibleWindows.filter(([start, end]) => end > start) } } });
          }
        },
      };
    },
  };
}

async function runCharacterModelRequest({ telemetry, sessionId, project, ...options }) {
  const observer = telemetry && createCharacterObserver(telemetry, {
    sessionId, project, model: options.model, effort: options.reasoningEffort,
  });
  let usage = null;
  let reportedModel = null;
  const result = await streamReply({
    ...options, allowUsageRetry: false, onRun: options.onRun ?? (() => {}),
    telemetry: {
      start(config) {
        const observation = observer?.start(config);
        return {
          ...observation,
          usage(value, model) {
            usage = chatUsage(value) ?? usage;
            reportedModel = label(model) || reportedModel;
            observation?.usage(value, model);
          },
        };
      },
    },
  });
  return {
    content: result.content,
    ...(result.toolCalls?.length ? { toolCalls: result.toolCalls } : {}),
    ...(result.finishReason != null ? { finishReason: result.finishReason } : {}),
    ...(result.reasoningContent ? { reasoningContent: result.reasoningContent } : {}),
    usage,
    reportedModel,
    apiRun: result.apiRun,
  };
}

module.exports = { chatUsage, createCharacterObserver, runCharacterModelRequest };
