"use strict";

const { digest } = require("../agent-integration/dispatch-authorization");
const { tokenCounts } = require("../telemetry/core");
const { readEvents } = require("../chat-provider");
const { fail } = require("./domain");

const ROOT = "https://api.openai.com/v1/";
const SCOPE = "chatgpt.tokens.use.direct";

// Only the main-process OAuth owner may supply this interface. It verifies ID
// tokens, manages registration and refresh, and attaches its own bearer to the
// exact grant in fetch(). Neither a profile key nor a renderer is an OAuth owner.
function createChatGPTPlanProvider(oauth) {
  let catalog;
  async function authorize() {
    const grant = await oauth?.getVerifiedGrant?.();
    if (!grant || grant.idTokenVerified !== true || typeof grant.fetch !== "function"
        || ![grant.clientId, grant.hostId, grant.subject, grant.workspaceId].every(s => typeof s === "string" && s.trim())
        || !Number.isFinite(grant.expiresAt) || grant.expiresAt <= Date.now()) fail("PLAN_NOT_CONNECTED");
    if (!Array.isArray(grant.scopes) || !grant.scopes.includes(SCOPE)) fail("PLAN_PERMISSION_REQUIRED");
    const identity = digest([grant.hostId, grant.clientId, grant.subject, grant.workspaceId]);
    return { grant, identity };
  }

  async function status() {
    try {
      await authorize();
      return { connected: true, protocol: "responses", hardOutputLimit: false };
    } catch (e) {
      catalog = null;
      return { connected: false, reason: e.code === "PLAN_PERMISSION_REQUIRED" ? e.code : "PLAN_NOT_CONNECTED" };
    }
  }

  async function request(grant, route, signal, body) {
    signal?.throwIfAborted();
    let response;
    try {
      response = await grant.fetch(ROOT + route, { redirect: "error", signal,
        ...(body ? { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(body) } : { method: "GET", headers: { Accept: "application/json" } }) });
    } catch { fail("PLAN_TRANSPORT_ERROR"); }
    if (!response.ok) {
      if ([401, 403].includes(response.status)) catalog = null;
      await response.body?.cancel().catch(() => {});
      fail("PLAN_HTTP_" + response.status);
    }
    return response;
  }

  async function listModels({ signal = AbortSignal.timeout(10000) } = {}) {
    catalog = null;
    const { identity, grant } = await authorize();
    const response = await request(grant, "models", signal);
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.models)) fail("PLAN_CATALOG_INVALID");
    const choices = new Map();
    for (const item of data.models) {
      if (item?.visibility !== "list" || typeof item.slug !== "string" || !/^[\w.:-]{1,160}$/.test(item.slug)) continue;
      choices.set(item.slug, typeof item.display_name === "string" ? item.display_name.slice(0, 160) : item.slug);
    }
    if ((await authorize()).identity !== identity) fail("PLAN_ACCOUNT_CHANGED");
    catalog = { identity, choices };
    return Array.from(choices, ([model, name]) => ({ model, name,
      selection: { model, identity: digest([identity, model]), effort: "", profileId: "chatgpt-plan" } }));
  }

  // Text only. The current MAS scheduler requires a server-side output cap.
  // Never silently drop that constraint or fall back to a metered API key.
  async function model({ selection, messages, maxOutputTokens, tools, signal = AbortSignal.timeout(60000), onDelta }) {
    const { identity, grant } = await authorize();
    if (maxOutputTokens != null) fail("PLAN_HARD_LIMIT_UNSUPPORTED");
    if (!catalog || identity !== catalog.identity || !catalog.choices.has(selection?.model)
        || selection.profileId !== "chatgpt-plan" || selection.identity !== digest([identity, selection.model])) fail("PLAN_SELECTION_CHANGED");
    if (tools?.length || selection.effort || !Array.isArray(messages) || !messages.length) fail("PLAN_INPUT_UNSUPPORTED");
    const input = messages.map(({ role, content }) => {
      if (!["system", "developer", "user", "assistant"].includes(role) || typeof content !== "string") fail("PLAN_INPUT_UNSUPPORTED");
      return { role: role === "system" ? "developer" : role, content };
    });
    const apiRun = { provider: "chatgpt-plan", protocol: "responses", requestedModel: selection.model,
      reportedModel: null, requestedEffort: null, sentEffort: null, confirmedEffort: null, effortSource: "provider",
      streaming: true, startedAt: Date.now(), error: null, usage: null };
    let content = "";
    try {
      const response = await request(grant, "responses", signal, { model: selection.model, input, store: false, stream: true });
      for await (const data of readEvents(response.body)) {
        const event = JSON.parse(data);
        if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
          content += event.delta;
          if (content.length > 256 * 1024) fail("PLAN_TEXT_LIMIT");
          onDelta?.(event.delta);
        }
        if (["error", "response.failed", "response.incomplete"].includes(event.type)) fail("PLAN_RESPONSE_FAILED");
        if (event.type !== "response.completed") continue;
        const { model: reported, usage, status } = event.response || {};
        if (status !== "completed" || !content.trim()) fail("PLAN_RESPONSE_FAILED");
        if (typeof reported === "string" && /^[\w.:-]{1,160}$/.test(reported)) apiRun.reportedModel = reported;
        if (usage) apiRun.usage = tokenCounts({ input: usage.input_tokens, cached: usage.input_tokens_details?.cached_tokens,
          output: usage.output_tokens, reasoning: usage.output_tokens_details?.reasoning_tokens, total: usage.total_tokens });
        return { content, reportedModel: apiRun.reportedModel, usage: apiRun.usage, apiRun };
      }
      fail("PLAN_INCOMPLETE");
    } catch (error) {
      apiRun.error = signal.aborted ? "CANCELLED" : /^PLAN_[A-Z0-9_]+$/.test(error.code) ? error.code : "PLAN_RESPONSE_FAILED";
      throw Object.assign(new Error(apiRun.error), { code: apiRun.error, apiRun });
    } finally {
      apiRun.endedAt = Date.now();
    }
  }
  return { status, listModels, model };
}

module.exports = { createChatGPTPlanProvider };
