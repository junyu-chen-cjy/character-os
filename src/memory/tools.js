"use strict";

const {
  MEMORY_LAYERS,
  MEMORY_CATEGORIES,
  cleanText,
} = require("./schema");
const { memoryRequest } = require("../chat-context");

const str = (description) => ({ type: "string", description });
const enumStr = (description, values) => ({ type: "string", description, enum: values });
const strArray = (description) => ({ type: "array", items: { type: "string" }, description });

function makeTool(name, description, properties, required, execute, prepareConfirmation) {
  return {
    name,
    description,
    parameters: {
      type: "object",
      properties,
      ...(required && required.length ? { required } : {}),
      additionalProperties: false,
    },
    timeoutMs: 10_000,
    execute,
    ...(prepareConfirmation ? { prepareConfirmation } : {}),
  };
}

function compactMemoryForModel(m) {
  return {
    id: m.id,
    layer: m.layer,
    category: m.category,
    content: m.content,
    ...(m.summary ? { summary: m.summary } : {}),
    ...(m.subjectKey ? { subjectKey: m.subjectKey } : {}),
    ...(m.projectName ? { project: m.projectName } : {}),
    ...(Array.isArray(m.tags) && m.tags.length ? { tags: m.tags } : {}),
    ...(Array.isArray(m.entities) && m.entities.length ? { entities: m.entities } : {}),
    sourceType: m.sourceType,
    userExplicit: Boolean(m.userExplicit),
    pinned: Boolean(m.pinned),
    allowRemote: m.allowRemote !== false,
    importance: m.importance,
    confidence: m.confidence,
    ...(m.freshness !== undefined ? { freshness: m.freshness } : {}),
    ...(m.retrievalScore !== undefined ? { retrievalScore: m.retrievalScore } : {}),
    status: m.status,
    version: m.version,
    updatedAt: new Date(m.updatedAt).toISOString(),
  };
}

function disabledInChatError() {
  return {
    status: "error",
    code: "memory_disabled_for_chat",
    error: "Memory is disabled for this chat session. Re-enable memory in the chat menu to read or modify memories here.",
  };
}

function createMemoryTools({ memoryCore }) {
  if (!memoryCore) throw new Error("createMemoryTools requires memoryCore");

  function memoryAccessError(ctx) {
    if (ctx.chatMemoryDisabled) return disabledInChatError();
    if (ctx.isRemoteEndpoint && !memoryCore.getSettings().allowRemoteMemoryContext) {
      return { status: "error", code: "remote_memory_disabled", error: "Remote memory access is disabled." };
    }
    return null;
  }

  const tools = [
    makeTool(
      "search_memory",
      "Search Character OS local long-term (L2 deep) and short-term (L1 shallow) memories using hybrid FTS, keyword, entity, project, freshness, and reliability ranking. Use whenever you need user preferences, work habits, project decisions, or past facts.",
      {
        query: str("Search query in the user's language (keywords, topic, entity, or question)."),
        layer: enumStr("Filter by memory layer: 'all' (default), 'deep' (L2), or 'shallow' (L1).", ["all", ...MEMORY_LAYERS]),
        category: enumStr("Optional category filter.", MEMORY_CATEGORIES),
        project: str("Optional project name filter."),
        include_archived: { type: "boolean", description: "Include archived memories (default false)." },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Max results to return (default 8)." },
      },
      ["query"],
      async (args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        const isRemoteEndpoint = ctx.isRemoteEndpoint === true;
        const res = await memoryCore.searchMemories({
          query: args.query,
          layer: args.layer || "all",
          category: args.category || "",
          project: args.project || "",
          includeArchived: args.include_archived === true,
          limit: args.limit || 8,
          isRemoteEndpoint,
          workingContext: ctx.workingContext || null,
          sessionId: ctx.sessionId || "",
        });
        return {
          status: "ok",
          totalMatched: res.totalMatched,
          skippedLocalOnlyCount: res.skippedLocalOnlyCount,
          items: res.items.map(compactMemoryForModel),
        };
      },
    ),

    makeTool(
      "get_memory",
      "Inspect one specific memory record by ID, including metadata, provenance, and revision history.",
      {
        id: str("Exact memory ID (e.g. mem_...)."),
      },
      ["id"],
      async (args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        const res = memoryCore.getMemory(args.id, {
          includeRevisions: !ctx.isRemoteEndpoint,
          isRemoteEndpoint: ctx.isRemoteEndpoint === true,
        });
        if (res.status !== "ok") return res;
        return {
          status: "ok",
          memory: compactMemoryForModel(res.memory),
          revisions: (res.revisions || []).slice(0, 8).map((r) => ({
            version: r.version,
            previousContent: r.previousContent,
            newContent: r.newContent,
            previousLayer: r.previousLayer,
            newLayer: r.newLayer,
            reason: r.reason,
            sourceType: r.sourceType,
            changedAt: new Date(r.changedAt).toISOString(),
          })),
        };
      },
    ),

    makeTool(
      "remember",
      "Persistently remember a concise fact, preference, work habit, project decision, or short-term plan in Character OS Memory Core. Automatically deduplicates, detects conflicts, and supersedes outdated facts on the same topic. Never store passwords, API keys, raw logs, or full source code.",
      {
        content: str("Concise, self-contained statement to remember (max 600 chars)."),
        layer: enumStr("Memory layer: 'deep' (L2 long-term facts/preferences/habits/decisions) or 'shallow' (L1 short-term plans/recent progress).", MEMORY_LAYERS),
        category: enumStr("Category of the memory.", MEMORY_CATEGORIES),
        summary: str("Optional short title/label (max 140 chars)."),
        subject_key: str("Optional canonical topic key for conflict updates (e.g. 'pref:model_quota_priority', 'plan:character-os')."),
        project: str("Optional associated project name."),
        tags: strArray("Optional concise tags (e.g. ['quota', 'workflow'])."),
        entities: strArray("Optional related entities (models, agents, projects, tools)."),
        pinned: { type: "boolean", description: "Pin this memory so it never auto-expires (use when user explicitly emphasizes permanence)." },
        allow_remote: { type: "boolean", description: "Whether this memory may be sent to remote LLM providers (default true; set false for local-only sensitive notes)." },
        importance: { type: "number", minimum: 0, maximum: 1, description: "Optional importance score 0..1." },
      },
      ["content"],
      async (args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        const requested = memoryRequest(ctx.originalRequest || "") === "remember" || /记住|记下|记录|remember|memorize|save/i.test(ctx.originalRequest || "");
        if (!requested) return { status: "error", error: "A user request to remember this fact is required." };
        const explicit = ctx.originalRequest.includes(args.content);
        const res = memoryCore.remember({
          content: args.content,
          layer: args.layer,
          category: args.category,
          summary: args.summary,
          subjectKey: args.subject_key,
          projectName: args.project,
          tags: args.tags,
          entities: args.entities,
          pinned: args.pinned === true,
          allowRemote: args.allow_remote !== false,
          importance: args.importance,
          userExplicit: explicit,
          sourceType: explicit ? "user_explicit" : "model_inferred",
          isRemoteEndpoint: ctx.isRemoteEndpoint,
          sourceSessionId: ctx.sessionId || "",
        });
        if (res.status !== "ok") return res;
        return {
          status: "ok",
          action: res.action,
          ...(res.supersededId ? { supersededId: res.supersededId } : {}),
          memory: res.memory && !(ctx.isRemoteEndpoint && !res.memory.allowRemote) ? compactMemoryForModel(res.memory) : null,
        };
      },
    ),

    makeTool(
      "update_memory",
      "Update an existing memory by ID (content, layer, category, tags, entities, pinned, allow_remote, or archive status) while preserving revision history. To delete a memory, call forget_memory instead.",
      {
        id: str("Exact memory ID to update."),
        content: str("Updated concise memory content."),
        layer: enumStr("Updated layer: 'shallow' (L1) or 'deep' (L2).", MEMORY_LAYERS),
        category: enumStr("Updated category.", MEMORY_CATEGORIES),
        summary: str("Updated short summary."),
        subject_key: str("Updated canonical topic key."),
        project: str("Updated project name."),
        tags: strArray("Updated tags."),
        entities: strArray("Updated entities."),
        pinned: { type: "boolean", description: "Pin/unpin this memory." },
        allow_remote: { type: "boolean", description: "Allow or disallow sending this memory to remote LLM providers." },
        status: enumStr("Lifecycle status ('active' or 'archived'). Use forget_memory to delete.", ["active", "archived"]),
        reason: str("Short reason for this update."),
      },
      ["id"],
      async (args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        if (args.status === "deleted") {
          return { status: "error", error: "Use forget_memory (which requires explicit user confirmation) to delete memories." };
        }
        const found = memoryCore.getMemory(args.id, { includeRevisions: false, isRemoteEndpoint: ctx.isRemoteEndpoint });
        if (found.status !== "ok") return found;
        if (memoryRequest(ctx.originalRequest || "") !== "update_memory" || !ctx.originalRequest.includes(args.id)) {
          return { status: "error", error: "A user request to update this memory is required." };
        }
        if (args.content && !ctx.originalRequest.includes(args.content)) {
          return { status: "error", error: "Use the exact new wording from the user's message." };
        }
        const res = memoryCore.updateMemory(args.id, {
          content: args.content,
          layer: args.layer,
          category: args.category,
          summary: args.summary,
          subjectKey: args.subject_key,
          projectName: args.project,
          tags: args.tags,
          entities: args.entities,
          pinned: args.pinned,
          allowRemote: args.allow_remote,
          status: args.status,
        }, {
          sourceType: "user_explicit",
          userExplicit: true,
          reason: args.reason || "user_requested_update",
        });
        if (res.status !== "ok") return res;
        return {
          status: "ok",
          action: res.action,
          memory: ctx.isRemoteEndpoint && !res.memory.allowRemote ? null : compactMemoryForModel(res.memory),
        };
      },
    ),

    makeTool(
      "forget_memory",
      "Permanently forget/delete one or more memories by ID or search query after explicit user confirmation. Deleted memories are tombstoned so auto-extraction and consolidation will never regenerate them. Does not delete chat transcripts.",
      {
        id: str("Optional exact memory ID to forget."),
        ids: strArray("Optional list of exact memory IDs to forget."),
        query: str("Optional search query to locate matching memories to forget when ID is unknown."),
        reason: str("Optional short reason for forgetting."),
      },
      [],
      async (args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        const confirmedIds = ctx.confirmation?.action === "forget_memory" && Array.isArray(ctx.confirmation.memoryIds)
          ? ctx.confirmation.memoryIds
          : null;
        if (!confirmedIds || !confirmedIds.length) {
          return { status: "error", error: "Explicit user confirmation is required before deleting memories." };
        }
        const res = memoryCore.forgetMemory({
          ids: confirmedIds,
          reason: args.reason || "user_confirmed_forget",
        });
        return res;
      },
      async (args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        const candidates = [];
        const seen = new Set();
        const directIds = [
          ...(typeof args.id === "string" && args.id.trim() ? [args.id.trim()] : []),
          ...(Array.isArray(args.ids) ? args.ids.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim()) : []),
        ];
        for (const memId of directIds) {
          const found = memoryCore.getMemory(memId, { includeRevisions: false, isRemoteEndpoint: ctx.isRemoteEndpoint === true });
          if (found.status === "ok" && found.memory && !seen.has(found.memory.id)) {
            seen.add(found.memory.id);
            candidates.push(found.memory);
          }
        }
        if (!candidates.length && typeof args.query === "string" && args.query.trim()) {
          const found = await memoryCore.searchMemories({
            query: args.query.trim(),
            limit: 6,
            minRelevance: 0.14,
            touchAccess: false,
            isRemoteEndpoint: ctx.isRemoteEndpoint === true,
          });
          for (const item of found.items || []) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              candidates.push(item);
            }
          }
        }
        if (!candidates.length) {
          return { status: "not_found", message: "No matching active memory was found to forget." };
        }
        const lines = candidates.map((m) => `[${m.layer === "deep" ? "L2" : "L1"} · ${m.id}] ${m.content}`);
        return {
          confirm: {
            action: "forget_memory",
            memoryIds: candidates.map((m) => m.id),
            count: candidates.length,
            message: lines.join("\n"),
          },
        };
      },
    ),

    makeTool(
      "list_memory",
      "List stored Character OS memories with pagination and optional layer/category/pinned filters. Use when the user asks what you currently remember about them.",
      {
        layer: enumStr("Layer filter: 'all' (default), 'deep' (L2), or 'shallow' (L1).", ["all", ...MEMORY_LAYERS]),
        category: enumStr("Optional category filter.", MEMORY_CATEGORIES),
        pinned: { type: "boolean", description: "Filter to pinned or unpinned memories." },
        status: enumStr("Status filter: 'active' (default) or 'archived'.", ["active", "archived"]),
        limit: { type: "integer", minimum: 1, maximum: 24, description: "Max items per page (default 12)." },
        offset: { type: "integer", minimum: 0, description: "Pagination offset." },
      },
      [],
      async (args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        const res = memoryCore.listMemories({
          layer: args.layer || "all",
          category: args.category || "",
          pinned: typeof args.pinned === "boolean" ? args.pinned : null,
          status: args.status || "active",
          limit: args.limit || 12,
          offset: args.offset || 0,
          isRemoteEndpoint: ctx.isRemoteEndpoint === true,
        });
        return {
          status: "ok",
          total: res.total,
          offset: res.offset,
          nextOffset: res.nextOffset,
          skippedLocalOnlyCount: res.skippedLocalOnlyCount,
          items: res.items.map(compactMemoryForModel),
        };
      },
    ),

    makeTool(
      "get_memory_summary",
      "Get a high-level summary of Character OS Memory Core: counts of shallow/deep/pinned/local-only/archived memories, categories, projects, settings, and recent maintenance runs.",
      {},
      [],
      async (_args, ctx = {}) => {
        const denied = memoryAccessError(ctx);
        if (denied) return denied;
        return memoryCore.getSummary({ isRemoteEndpoint: ctx.isRemoteEndpoint === true });
      },
    ),

    makeTool(
      "get_character_identity",
      "Read the Character OS L3 Core Identity (character ID, name, persona, speaking style, user relationship, long-term principles, version). Independent of the active LLM model.",
      {},
      [],
      async () => {
        const identity = memoryCore.getIdentity();
        return {
          status: "ok",
          identity,
        };
      },
    ),

    makeTool(
      "update_character_identity",
      "Propose an update to the user-controlled L3 Core Identity (name, persona, speakingStyle, userRelationship, principles) ONLY when the user explicitly requests changing the character's identity. Always requires explicit user confirmation.",
      {
        name: str("Updated character name."),
        persona: str("Updated personality description."),
        speaking_style: str("Updated speaking/response style."),
        user_relationship: str("Updated relationship description with the user."),
        principles: strArray("Updated long-term behavioral principles."),
      },
      [],
      async (_args, ctx = {}) => {
        if (ctx.confirmation?.action !== "update_character_identity" || !ctx.confirmation.patch) {
          return { status: "error", error: "Explicit user confirmation is required to modify Core Identity." };
        }
        return memoryCore.updateIdentity(ctx.confirmation.patch, { source: "user_confirmed_tool" });
      },
      async (args) => {
        const patch = {};
        const lines = [];
        if (typeof args.name === "string" && args.name.trim()) {
          patch.name = cleanText(args.name, 80);
          lines.push(`Name: ${patch.name}`);
        }
        if (typeof args.persona === "string" && args.persona.trim()) {
          patch.persona = cleanText(args.persona, 1200);
          lines.push(`Persona: ${patch.persona}`);
        }
        if (typeof args.speaking_style === "string" && args.speaking_style.trim()) {
          patch.speakingStyle = cleanText(args.speaking_style, 800);
          lines.push(`Speaking Style: ${patch.speakingStyle}`);
        }
        if (typeof args.user_relationship === "string" && args.user_relationship.trim()) {
          patch.userRelationship = cleanText(args.user_relationship, 600);
          lines.push(`Relationship: ${patch.userRelationship}`);
        }
        if (Array.isArray(args.principles) && args.principles.length) {
          patch.principles = args.principles.map((p) => cleanText(String(p || ""), 240)).filter(Boolean).slice(0, 12);
          lines.push(`Principles: ${patch.principles.join("; ")}`);
        }
        if (!lines.length) {
          return { status: "error", error: "Specify at least one core identity field to update." };
        }
        return {
          confirm: {
            action: "update_character_identity",
            patch,
            message: lines.join("\n"),
          },
        };
      },
    ),
  ];

  return Object.fromEntries(tools.map((item) => [item.name, item]));
}

module.exports = { createMemoryTools };
