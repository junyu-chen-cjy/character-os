"use strict";

const {
  MEMORY_SCHEMA_VERSION,
  SOURCE_PRIORITY,
  DEFAULT_CONFIDENCE_BY_SOURCE,
  DEFAULT_IMPORTANCE_BY_CATEGORY,
  SHALLOW_TTL_MS,
  MAX_CONTENT_CHARS,
  MAX_SUMMARY_CHARS,
  MAX_TAGS,
  MAX_ENTITIES,
  createMemoryId,
  createRevisionId,
  createSuppressionId,
  clampUnit,
  cleanText,
  normalizeStringList,
  normalizeLayer,
  normalizeCategory,
  normalizeSourceType,
  normalizeStatus,
  normalizeSubjectKey,
  contentHash,
  extractSearchTokens,
  tokenSimilarity,
} = require("./schema");
const { validateMemoryCandidate } = require("./safety");
const { createMemoryStore } = require("./store");
const {
  DEFAULT_MIN_RELEVANCE,
  computeFreshness,
  computeUserConfirmation,
  isMemoryExpired,
  cosineSimilarity,
  rankMemories,
  buildIdentityPrompt,
  packContextMemories,
} = require("./retrieval");

const PROMOTE_MIN_EVIDENCE = 2;
const PROMOTE_MIN_CONFIDENCE = 0.75;
const PROMOTE_MIN_IMPORTANCE = 0.65;

// Infer a stable topic key when caller didn't pass an explicit subjectKey,
// enabling conflict detection & fact updates for common preference/project updates.
function inferSubjectKey({ content, category, entities }) {
  const lower = String(content || "").toLowerCase();
  if (category === "preference" || category === "habit") {
    if (/(额度|配额|重置|quota|reset|模型.*优先|优先.*模型|model.*priority)/.test(lower)) {
      return "pref:model_quota_priority";
    }
    if (/(注释|comment).*(英文|中文|english|chinese)/.test(lower) || /(英文|中文|english|chinese).*(注释|comment)/.test(lower)) {
      return "pref:code_comment_language";
    }
    if (/(回答|回复|输出|汇报|总结|response|reply|answer).*(先给结论|简洁|详细|英文|中文|concise|brief|detail|markdown|bullet)/.test(lower)) {
      return "pref:response_style";
    }
    if (/(时区|timezone|作息|工作时间|schedule|working hours)/.test(lower)) {
      return "pref:work_schedule";
    }
  }
  if (category === "preference" && Array.isArray(entities) && entities.length === 1) {
    const slug = normalizeSubjectKey(entities[0]);
    if (slug) return `pref:${slug}`;
  }
  return "";
}

function shouldPromoteToDeep(memory) {
  if (!memory || memory.layer === "deep") return false;
  if (memory.pinned) return true;
  if (memory.evidenceCount >= PROMOTE_MIN_EVIDENCE
    && memory.confidence >= PROMOTE_MIN_CONFIDENCE
    && memory.importance >= PROMOTE_MIN_IMPORTANCE) {
    return true;
  }
  return false;
}

function formatMemoryForView(memory, nowMs) {
  if (!memory) return null;
  const freshness = computeFreshness(memory, nowMs);
  const userConfirmation = computeUserConfirmation(memory);
  const effectiveWeight = clampUnit(
    0.34 * memory.importance
    + 0.26 * memory.confidence
    + 0.22 * freshness
    + 0.18 * userConfirmation,
    0,
  );
  return {
    ...memory,
    freshness,
    userConfirmation,
    effectiveWeight,
    expired: isMemoryExpired(memory, nowMs),
  };
}

function createMemoryCore({
  directory,
  filePath,
  now = Date.now,
  embeddingProvider = null,
  onError = () => {},
} = {}) {
  const store = createMemoryStore({ directory, filePath, now, onError });
  const listeners = new Set();
  const embeddingCache = new Map();

  function emitChange(event) {
    for (const cb of listeners) {
      try { cb(event); } catch {}
    }
  }

  function open() {
    return store.open();
  }

  function close() {
    embeddingCache.clear();
    store.close();
  }

  function getCharacterId() {
    return store.getCharacterId();
  }

  function getIdentity() {
    return store.getIdentity();
  }

  function updateIdentity(patch = {}, { source = "user" } = {}) {
    // Hard architectural boundary: automatic extraction can NEVER mutate L3 Core Identity.
    if (source !== "user" && source !== "user_confirmed_tool" && source !== "import") {
      return { status: "error", error: "Core identity can only be changed by explicit user action." };
    }
    const updated = store.saveIdentity(patch);
    emitChange({ type: "identity-updated", identity: updated });
    return { status: "ok", identity: updated };
  }

  function getSettings() {
    return store.getSettings();
  }

  function updateSettings(patch = {}) {
    const updated = store.saveSettings(patch);
    emitChange({ type: "settings-updated", settings: updated });
    return { status: "ok", settings: updated };
  }

  function isSuppressed({ content, hash, subjectKey, exactOnly = false }) {
    // Explicit user remember intentionally overrides earlier suppression.
    const suppressions = store.listSuppressions();
    if (!suppressions.length) return null;
    const candidateTokens = new Set(extractSearchTokens(content));
    for (const sup of suppressions) {
      if (hash && sup.contentHash && sup.contentHash === hash) return sup;
      if (subjectKey && sup.subjectKey && sup.subjectKey === subjectKey) {
        return sup;
      }
      if (!exactOnly && !sup.subjectKey?.startsWith("experience-v1/") && Array.isArray(sup.tokens) && sup.tokens.length >= 2 && candidateTokens.size >= 2) {
        let overlap = 0;
        for (const tok of sup.tokens) {
          if (candidateTokens.has(tok)) overlap += 1;
        }
        const dice = (2 * overlap) / (sup.tokens.length + candidateTokens.size);
        if (dice >= 0.68) return sup;
      }
    }
    return null;
  }

  function findConflictTarget(activeMemories, { subjectKey, category, content, entities, projectName }) {
    if (subjectKey) {
      const bySubject = activeMemories.find((m) => m.subjectKey && m.subjectKey === subjectKey);
      if (bySubject) return { target: bySubject, reason: `subject_key:${subjectKey}` };
    }
    // Check strong near-duplicate or same-topic preference/plan update
    let bestNear = null;
    let bestSim = 0;
    for (const m of activeMemories) {
      if (m.category !== category) continue;
      const sim = tokenSimilarity(m.content, content);
      if (sim > bestSim) {
        bestSim = sim;
        bestNear = m;
      }
    }
    if (bestNear && bestSim >= 0.78) {
      return { target: bestNear, reason: "near_duplicate", similarity: bestSim };
    }
    // Same project + same plan/decision category with substantial overlap -> update candidate
    if (projectName && (category === "plan" || category === "decision")) {
      const projLower = projectName.toLowerCase();
      const sameProj = activeMemories.find((m) => (
        m.category === category
        && m.projectName
        && m.projectName.toLowerCase() === projLower
        && tokenSimilarity(m.content, content) >= 0.45
      ));
      if (sameProj) return { target: sameProj, reason: `project_update:${projectName}` };
    }
    if (entities.length && (category === "preference" || category === "habit")) {
      const entSet = new Set(entities.map((e) => e.toLowerCase()));
      const sameEnt = activeMemories.find((m) => {
        if (m.category !== category) return false;
        const shared = (m.entities || []).filter((e) => entSet.has(String(e).toLowerCase()));
        return shared.length > 0 && tokenSimilarity(m.content, content) >= 0.48;
      });
      if (sameEnt) return { target: sameEnt, reason: "entity_preference_update" };
    }
    return null;
  }

  function remember(input = {}) {
    const userExplicit = input.userExplicit === true || input.sourceType === "user_explicit";
    const sourceType = normalizeSourceType(input.sourceType, userExplicit);
    const content = cleanText(input.content, MAX_CONTENT_CHARS);

    const validation = validateMemoryCandidate(content, { userExplicit, sourceType });
    if (!validation.ok) {
      return {
        status: "rejected",
        reason: validation.reason,
        error: `Memory rejected (${validation.reason}). Secrets, credentials, raw logs, full source code, and chitchat cannot be stored.`,
      };
    }

    const category = normalizeCategory(input.category);
    const layer = normalizeLayer(input.layer, { category, userExplicit });
    const summary = cleanText(input.summary || "", MAX_SUMMARY_CHARS);
    const tags = normalizeStringList(input.tags, { maxItems: MAX_TAGS, maxLength: 48, lowercase: true });
    const entities = normalizeStringList(input.entities, { maxItems: MAX_ENTITIES, maxLength: 64 });
    const projectName = cleanText(input.projectName || input.project || "", 120);
    const projectId = cleanText(input.projectId || "", 80);
    const sourceSessionId = cleanText(input.sourceSessionId || "", 120);
    const sourceEventRef = cleanText(input.sourceEventRef || "", 120);
    const subjectKey = normalizeSubjectKey(input.subjectKey || input.subject_key || "")
      || inferSubjectKey({ content, category, projectName, entities });
    const hash = contentHash(content);
    const pinned = input.pinned === true;
    const allowRemote = input.allowRemote !== false && input.allow_remote !== false;
    const importance = clampUnit(input.importance, DEFAULT_IMPORTANCE_BY_CATEGORY[category] ?? 0.6);
    const confidence = clampUnit(input.confidence, DEFAULT_CONFIDENCE_BY_SOURCE[sourceType] ?? 0.6);
    const relatedIds = normalizeStringList(input.relatedIds, { maxItems: 12, maxLength: 64 });
    const ts = now();
    const characterId = getCharacterId();

    const deliberateWrite = userExplicit && !input.autoExtracted;
    // Managed experience cards have stable subjects. Do not merge them with
    // another cohort or suppress a different cohort with similar counters.
    const managed = ref => ref?.startsWith("experience-v1/");
    const sameDomain = m => managed(sourceEventRef) || managed(m.sourceEventRef)
      ? sourceEventRef === m.sourceEventRef : true;
    const suppressed = !deliberateWrite && isSuppressed({ content, hash, subjectKey, exactOnly: managed(sourceEventRef) });
    if (suppressed) {
      return {
        status: "ok",
        action: "suppressed",
        reason: "matches_deleted_memory_suppression",
        suppressionId: suppressed.id,
      };
    }

    // 1. Exact duplicate check
    const exactMatches = store.findActiveByHash(hash, characterId).filter(sameDomain);
    if (exactMatches.length > 0) {
      const existing = exactMatches[0];
      if (input.isRemoteEndpoint && !existing.allowRemote) return { status: "error", code: "local_only_memory" };
      const isDistinctEvidence = Boolean(
        (sourceSessionId && existing.sourceSessionId && sourceSessionId !== existing.sourceSessionId)
        || (userExplicit && !existing.userExplicit),
      );
      const nextSourcePriority = SOURCE_PRIORITY[sourceType] || 1;
      const curSourcePriority = SOURCE_PRIORITY[existing.sourceType] || 1;
      const nextSourceType = nextSourcePriority >= curSourcePriority ? sourceType : existing.sourceType;
      const nextExplicit = existing.userExplicit || userExplicit;
      const nextPinned = existing.pinned || pinned;
      const nextEvidence = existing.evidenceCount + (isDistinctEvidence ? 1 : 0);
      const nextConfidence = Math.max(existing.confidence, confidence);
      const nextImportance = Math.max(existing.importance, importance);
      const mergedTags = normalizeStringList([...(existing.tags || []), ...tags], { maxItems: MAX_TAGS, maxLength: 48, lowercase: true });
      const mergedEntities = normalizeStringList([...(existing.entities || []), ...entities], { maxItems: MAX_ENTITIES, maxLength: 64 });
      let nextLayer = existing.layer === "deep" || layer === "deep" ? "deep" : "shallow";
      const candidate = {
        ...existing,
        layer: nextLayer,
        tags: mergedTags,
        entities: mergedEntities,
        subjectKey: existing.subjectKey || subjectKey,
        projectName: existing.projectName || projectName,
        sourceType: nextSourceType,
        userExplicit: nextExplicit,
        pinned: nextPinned,
        allowRemote: input.allowRemote === false || input.allow_remote === false ? false : existing.allowRemote,
        evidenceCount: nextEvidence,
        confidence: nextConfidence,
        importance: nextImportance,
        updatedAt: ts,
        lastConfirmedAt: ts,
      };
      if (shouldPromoteToDeep(candidate)) {
        candidate.layer = "deep";
        candidate.expiresAt = null;
      }
      if (candidate.layer === "deep") candidate.expiresAt = null;
      if (candidate.layer !== existing.layer) candidate.version = existing.version + 1;
      const saved = store.upsertMemory(candidate, candidate.layer !== existing.layer ? {
        id: createRevisionId(),
        memoryId: existing.id,
        version: existing.version + 1,
        previousContent: existing.content,
        newContent: candidate.content,
        previousLayer: existing.layer,
        newLayer: candidate.layer,
        previousStatus: existing.status,
        newStatus: candidate.status,
        reason: "promoted_on_corroboration",
        sourceType: nextSourceType,
        changedAt: ts,
      } : null);
      emitChange({ type: "memory-updated", memory: saved });
      return { status: "ok", action: "deduplicated", memory: formatMemoryForView(saved, ts) };
    }

    // 2. Conflict / near-duplicate detection
    const activeMemories = store.listMemories({ characterId, includeNonActive: false });
    const conflict = findConflictTarget(activeMemories.filter(sameDomain), { subjectKey, category, content, entities, projectName });

    if (conflict) {
      const existing = conflict.target;
      if (input.isRemoteEndpoint && !existing.allowRemote) return { status: "error", code: "local_only_memory" };
      // CRITICAL INVARIANT: model inference cannot overwrite user-explicit facts.
      if ((existing.userExplicit || existing.sourceType === "user_explicit") && !userExplicit) {
        return {
          status: "ok",
          action: "conflict_blocked_by_explicit",
          reason: "model_inferred_cannot_override_user_explicit",
          memory: formatMemoryForView(existing, ts),
        };
      }

      // Near duplicate with very high similarity and same assertion -> merge in place
      if (conflict.reason === "near_duplicate" && !input.forceSupersede) {
        const incomingStronger = (SOURCE_PRIORITY[sourceType] || 1) >= (SOURCE_PRIORITY[existing.sourceType] || 1);
        const nextVersion = existing.version + 1;
        const nextContent = incomingStronger ? content : existing.content;
        const wordingChanged = nextContent !== existing.content;
        const isDistinctEvidence = Boolean(sourceSessionId && existing.sourceSessionId && sourceSessionId !== existing.sourceSessionId);
        const merged = {
          ...existing,
          content: nextContent,
          contentHash: contentHash(nextContent),
          summary: wordingChanged ? summary : existing.summary || summary,
          subjectKey: subjectKey || existing.subjectKey,
          layer: (existing.layer === "deep" || layer === "deep") ? "deep" : "shallow",
          tags: wordingChanged ? tags : existing.tags,
          entities: wordingChanged ? entities : existing.entities,
          projectName: projectName || existing.projectName,
          sourceType: incomingStronger ? sourceType : existing.sourceType,
          userExplicit: existing.userExplicit || userExplicit,
          pinned: existing.pinned || pinned,
          allowRemote: input.allowRemote === false || input.allow_remote === false ? false : existing.allowRemote,
          evidenceCount: existing.evidenceCount + (isDistinctEvidence ? 1 : 0),
          confidence: Math.max(existing.confidence, confidence),
          importance: Math.max(existing.importance, importance),
          version: nextVersion,
          updatedAt: ts,
          lastConfirmedAt: ts,
        };
        if (shouldPromoteToDeep(merged)) {
          merged.layer = "deep";
          merged.expiresAt = null;
        }
        const saved = store.upsertMemory(merged, {
          id: createRevisionId(),
          memoryId: existing.id,
          version: nextVersion,
          previousContent: existing.content,
          newContent: merged.content,
          previousLayer: existing.layer,
          newLayer: merged.layer,
          previousStatus: existing.status,
          newStatus: merged.status,
          reason: "merged_near_duplicate",
          sourceType,
          changedAt: ts,
        });
        emitChange({ type: "memory-updated", memory: saved });
        return { status: "ok", action: "merged", memory: formatMemoryForView(saved, ts) };
      }

      // Supersede outdated fact with the updated fact while keeping full lineage.
      const newId = createMemoryId();
      const nextLayer = existing.layer === "deep" || layer === "deep" ? "deep" : "shallow";
      const nextPinned = pinned || existing.pinned;
      const newMem = {
        id: newId,
        characterId,
        layer: nextLayer,
        category,
        content,
        summary,
        subjectKey: subjectKey || existing.subjectKey,
        tags,
        entities,
        projectId: projectId || existing.projectId,
        projectName: projectName || existing.projectName,
        sourceType,
        sourceSessionId,
        sourceEventRef,
        importance: Math.max(importance, existing.importance * 0.9),
        confidence,
        status: "active",
        userExplicit,
        pinned: nextPinned,
        allowRemote: input.allowRemote === false || input.allow_remote === false ? false : existing.allowRemote,
        evidenceCount: 1,
        relatedIds: normalizeStringList([...relatedIds, existing.id], { maxItems: 12, maxLength: 64 }),
        supersedesId: existing.id,
        supersededById: null,
        version: 1,
        contentHash: hash,
        expiresAt: nextLayer === "shallow" && !nextPinned ? ts + SHALLOW_TTL_MS : null,
        createdAt: ts,
        updatedAt: ts,
        lastAccessedAt: null,
        lastConfirmedAt: ts,
      };
      const oldUpdated = {
        ...existing,
        status: "superseded",
        supersededById: newId,
        version: existing.version + 1,
        updatedAt: ts,
      };
      const saved = store.runInTransaction(() => {
        store.upsertMemory(oldUpdated, {
          id: createRevisionId(),
          memoryId: existing.id,
          version: oldUpdated.version,
          previousContent: existing.content,
          newContent: content,
          previousLayer: existing.layer,
          newLayer: nextLayer,
          previousStatus: existing.status,
          newStatus: "superseded",
          reason: `superseded_by:${newId} (${conflict.reason})`,
          sourceType,
          changedAt: ts,
        });
        return store.upsertMemory(newMem, {
          id: createRevisionId(),
          memoryId: newId,
          version: 1,
          previousContent: existing.content,
          newContent: content,
          previousLayer: existing.layer,
          newLayer: nextLayer,
          previousStatus: "",
          newStatus: "active",
          reason: `supersedes:${existing.id}`,
          sourceType,
          changedAt: ts,
        });
      });
      emitChange({ type: "memory-superseded", memory: saved, supersededId: existing.id });
      return {
        status: "ok",
        action: "superseded",
        supersededId: existing.id,
        memory: formatMemoryForView(saved, ts),
      };
    }

    // 3. Fresh insert
    const newMem = {
      id: createMemoryId(),
      characterId,
      layer,
      category,
      content,
      summary,
      subjectKey,
      tags,
      entities,
      projectId,
      projectName,
      sourceType,
      sourceSessionId,
      sourceEventRef,
      importance,
      confidence,
      status: "active",
      userExplicit,
      pinned,
      allowRemote,
      evidenceCount: 1,
      relatedIds,
      supersedesId: null,
      supersededById: null,
      version: 1,
      contentHash: hash,
      expiresAt: layer === "shallow" && !pinned ? ts + SHALLOW_TTL_MS : null,
      createdAt: ts,
      updatedAt: ts,
      lastAccessedAt: null,
      lastConfirmedAt: ts,
    };
    const saved = store.upsertMemory(newMem, {
      id: createRevisionId(),
      memoryId: newMem.id,
      version: 1,
      previousContent: "",
      newContent: newMem.content,
      previousLayer: "",
      newLayer: newMem.layer,
      previousStatus: "",
      newStatus: "active",
      reason: "created",
      sourceType,
      changedAt: ts,
    });
    if (deliberateWrite) store.clearSuppressionForExplicit({ characterId, contentHash: hash, subjectKey });
    emitChange({ type: "memory-created", memory: saved });
    return { status: "ok", action: "created", memory: formatMemoryForView(saved, ts) };
  }

  function updateMemory(id, patch = {}, { sourceType = "user_explicit", userExplicit = true, reason = "updated" } = {}) {
    const existing = store.getMemory(id);
    if (!existing || existing.status === "deleted") {
      return { status: "error", error: `Memory "${id}" was not found.` };
    }
    if ((existing.userExplicit || existing.sourceType === "user_explicit") && !userExplicit) {
      return { status: "error", error: "Model inference cannot overwrite a user-explicit memory." };
    }

    const ts = now();
    let nextContent = existing.content;
    if (typeof patch.content === "string") {
      const cleaned = cleanText(patch.content, MAX_CONTENT_CHARS);
      const validation = validateMemoryCandidate(cleaned, { userExplicit, sourceType });
      if (!validation.ok) {
        return { status: "error", error: `Updated content rejected (${validation.reason}).` };
      }
      nextContent = cleaned;
    }

    const nextCategory = patch.category !== undefined ? normalizeCategory(patch.category) : existing.category;
    const contentChanged = nextContent !== existing.content;
    // Managed experience entities encode its routing scope. Ordinary memory
    // annotations describe the previous wording and must change with it.
    const replaceAnnotations = contentChanged && !existing.sourceEventRef?.startsWith("experience-v1/");
    const nextLayer = patch.layer !== undefined
      ? normalizeLayer(patch.layer, { category: nextCategory, userExplicit })
      : existing.layer;
    const nextPinned = typeof patch.pinned === "boolean" ? patch.pinned : existing.pinned;
    const nextStatus = patch.status !== undefined ? normalizeStatus(patch.status) : existing.status;
    if (nextStatus === "deleted") {
      return forgetMemory({ id, reason: reason || "deleted_via_update" });
    }
    const nextAllowRemote = typeof patch.allowRemote === "boolean"
      ? patch.allowRemote
      : typeof patch.allow_remote === "boolean"
        ? patch.allow_remote
        : existing.allowRemote;
    const nextTags = patch.tags !== undefined
      ? normalizeStringList(patch.tags, { maxItems: MAX_TAGS, maxLength: 48, lowercase: true })
      : replaceAnnotations ? [] : existing.tags;
    const nextEntities = patch.entities !== undefined
      ? normalizeStringList(patch.entities, { maxItems: MAX_ENTITIES, maxLength: 64 })
      : replaceAnnotations ? [] : existing.entities;
    const nextProjectName = patch.projectName !== undefined || patch.project !== undefined
      ? cleanText(patch.projectName ?? patch.project ?? "", 120)
      : existing.projectName;
    const nextSubjectKey = patch.subjectKey !== undefined || patch.subject_key !== undefined
      ? normalizeSubjectKey(patch.subjectKey ?? patch.subject_key ?? "")
      : replaceAnnotations ? inferSubjectKey({ content: nextContent, category: nextCategory, entities: nextEntities }) || "" : existing.subjectKey;
    const nextSummary = patch.summary !== undefined ? cleanText(patch.summary, MAX_SUMMARY_CHARS) : replaceAnnotations ? "" : existing.summary;
    const nextImportance = patch.importance !== undefined ? clampUnit(patch.importance, existing.importance) : existing.importance;
    const nextConfidence = patch.confidence !== undefined
      ? clampUnit(patch.confidence, existing.confidence)
      : (userExplicit ? Math.max(existing.confidence, 0.95) : existing.confidence);
    const nextExpiresAt = (nextLayer === "deep" || nextPinned)
      ? null
      : (existing.expiresAt || ts + SHALLOW_TTL_MS);

    const nextVersion = existing.version + 1;
    const updated = {
      ...existing,
      content: nextContent,
      contentHash: contentHash(nextContent),
      summary: nextSummary,
      category: nextCategory,
      layer: nextLayer,
      tags: nextTags,
      entities: nextEntities,
      projectName: nextProjectName,
      subjectKey: nextSubjectKey,
      importance: nextImportance,
      confidence: nextConfidence,
      status: nextStatus,
      sourceType: contentChanged && userExplicit ? "user_explicit" : existing.sourceType,
      userExplicit: existing.userExplicit || userExplicit,
      pinned: nextPinned,
      allowRemote: nextAllowRemote,
      expiresAt: nextExpiresAt,
      evidenceCount: reason === "experience_evidence_sync" && Number.isSafeInteger(patch.evidenceCount)
        ? Math.max(1, patch.evidenceCount) : existing.evidenceCount,
      version: nextVersion,
      updatedAt: ts,
      lastConfirmedAt: userExplicit ? ts : existing.lastConfirmedAt,
    };

    const saved = store.upsertMemory(updated, {
      id: createRevisionId(),
      memoryId: existing.id,
      version: nextVersion,
      previousContent: existing.content,
      newContent: updated.content,
      previousLayer: existing.layer,
      newLayer: updated.layer,
      previousStatus: existing.status,
      newStatus: updated.status,
      reason: cleanText(reason || "updated", 160),
      sourceType,
      changedAt: ts,
    });
    emitChange({ type: "memory-updated", memory: saved });
    return { status: "ok", action: "updated", memory: formatMemoryForView(saved, ts) };
  }

  function forgetMemory({ id, ids, reason = "user_forgotten" } = {}) {
    const targetIds = Array.from(new Set([
      ...(typeof id === "string" && id.trim() ? [id.trim()] : []),
      ...(Array.isArray(ids) ? ids.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim()) : []),
    ]));
    if (!targetIds.length) {
      return { status: "error", error: "Provide at least one memory id to forget." };
    }

    const ts = now();
    const deleted = [];

    store.runInTransaction(() => {
      for (const memId of targetIds) {
        const existing = store.getMemory(memId);
        if (!existing || existing.status === "deleted") continue;
        const tokens = extractSearchTokens(existing.content);
        const tombstoned = {
          ...existing,
          status: "deleted",
          pinned: false,
          version: existing.version + 1,
          updatedAt: ts,
        };
        store.upsertMemory(tombstoned, {
          id: createRevisionId(),
          memoryId: existing.id,
          version: tombstoned.version,
          previousContent: existing.content,
          newContent: "",
          previousLayer: existing.layer,
          newLayer: existing.layer,
          previousStatus: existing.status,
          newStatus: "deleted",
          reason: cleanText(reason, 160),
          sourceType: "user_explicit",
          changedAt: ts,
        });
        store.addSuppression({
          id: createSuppressionId(),
          characterId: existing.characterId,
          memoryId: existing.id,
          contentHash: existing.contentHash || contentHash(existing.content),
          subjectKey: existing.subjectKey || "",
          tokens,
          sourceSessionId: existing.sourceSessionId || "",
          reason: cleanText(reason, 160),
          createdAt: ts,
        });
        deleted.push({ id: existing.id, content: existing.content, layer: existing.layer });
      }
    });

    if (!deleted.length) {
      return { status: "not_found", deletedCount: 0, deleted: [] };
    }
    emitChange({ type: "memory-deleted", ids: deleted.map((d) => d.id) });
    return { status: "ok", action: "deleted", deletedCount: deleted.length, deleted };
  }

  function getMemory(id, { includeRevisions = true, isRemoteEndpoint = false } = {}) {
    const mem = store.getMemory(id);
    if (!mem || mem.status === "deleted") {
      return { status: "error", error: `Memory "${id}" was not found.` };
    }
    if (isRemoteEndpoint && mem.allowRemote === false) {
      return {
        status: "error",
        code: "local_only_memory",
        error: "This memory is marked local-only and cannot be sent to a remote model.",
      };
    }
    const ts = now();
    const revisions = includeRevisions ? store.listRevisions(id, 20) : undefined;
    return {
      status: "ok",
      memory: formatMemoryForView(mem, ts),
      ...(revisions ? { revisions } : {}),
    };
  }

  async function computeOptionalEmbeddingScores(queryText, memories) {
    if (!embeddingProvider || typeof embeddingProvider.embed !== "function" || !queryText) {
      return null;
    }
    try {
      const qVec = await embeddingProvider.embed(queryText);
      if (!qVec) return null;
      const map = new Map();
      for (const mem of memories.slice(0, 80)) {
        const cacheKey = `${mem.id}:${mem.version}`;
        let mVec = embeddingCache.get(cacheKey);
        if (!mVec) {
          mVec = await embeddingProvider.embed(`${mem.content} ${(mem.tags || []).join(" ")} ${(mem.entities || []).join(" ")}`);
          if (mVec) {
            if (embeddingCache.size > 500) embeddingCache.clear();
            embeddingCache.set(cacheKey, mVec);
          }
        }
        if (mVec) map.set(mem.id, cosineSimilarity(qVec, mVec));
      }
      return map;
    } catch {
      return null;
    }
  }

  function searchMemoriesSync({
    query = "",
    layer = "all",
    category = "",
    project = "",
    includeArchived = false,
    limit = 10,
    minRelevance = 0.16,
    isRemoteEndpoint = false,
    workingContext = null,
    sessionId = "",
    touchAccess = true,
    embeddingScores = null,
  } = {}) {
    const ts = now();
    const characterId = getCharacterId();
    const all = store.listMemories({ characterId, includeNonActive: includeArchived });
    const filtered = all.filter((m) => {
      if (layer === "shallow" || layer === "deep") {
        if (m.layer !== layer) return false;
      }
      if (category && m.category !== normalizeCategory(category)) return false;
      if (project) {
        const p = project.trim().toLowerCase();
        const hay = `${m.projectName} ${(m.entities || []).join(" ")} ${m.content}`.toLowerCase();
        if (!hay.includes(p)) return false;
      }
      return true;
    });

    const ftsScores = query && query.trim()
      ? store.searchFts(query, { characterId, limit: 60 })
      : new Map();

    const { ranked, skippedLocalOnlyCount } = rankMemories({
      memories: filtered,
      query,
      ftsScores,
      workingContext,
      sessionId,
      nowMs: ts,
      minRelevance: query && query.trim() ? minRelevance : 0,
      includeArchived,
      isRemoteEndpoint,
      embeddingScores,
    });

    const capped = ranked.slice(0, Math.max(1, Math.min(50, Number(limit) || 10)));
    if (touchAccess && capped.length) {
      // Retrieval ONLY updates lastAccessedAt; NEVER increases confidence or evidenceCount.
      store.markAccessed(capped.map((r) => r.memory.id), ts);
    }

    return {
      status: "ok",
      items: capped.map((r) => ({
        ...formatMemoryForView(r.memory, ts),
        retrievalScore: r.score,
        scoreBreakdown: r.breakdown,
      })),
      totalMatched: ranked.length,
      skippedLocalOnlyCount,
    };
  }

  async function searchMemories(options = {}) {
    const characterId = getCharacterId();
    let embeddingScores = null;
    if (embeddingProvider && options.query && options.query.trim()) {
      const candidates = store.listMemories({ characterId, includeNonActive: Boolean(options.includeArchived) });
      embeddingScores = await computeOptionalEmbeddingScores(options.query, candidates);
    }
    return searchMemoriesSync({ ...options, embeddingScores });
  }

  function listMemories({
    layer = "all",
    category = "",
    pinned = null,
    status = "active",
    search = "",
    limit = 30,
    offset = 0,
    isRemoteEndpoint = false,
  } = {}) {
    const ts = now();
    const characterId = getCharacterId();
    const includeNonActive = status === "all" || status === "archived" || status === "superseded";
    let items = store.listMemories({ characterId, includeNonActive });
    let skippedLocalOnlyCount = 0;

    items = items.filter((m) => {
      if (m.status === "deleted") return false;
      if (status !== "all" && m.status !== status) return false;
      if (layer === "shallow" || layer === "deep") {
        if (m.layer !== layer) return false;
      }
      if (category && m.category !== normalizeCategory(category)) return false;
      if (typeof pinned === "boolean" && m.pinned !== pinned) return false;
      if (isRemoteEndpoint && m.allowRemote === false) {
        skippedLocalOnlyCount += 1;
        return false;
      }
      return true;
    });

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      const fts = store.searchFts(search, { characterId, limit: 100 });
      items = items.filter((m) => (
        fts.has(m.id)
        || m.content.toLowerCase().includes(q)
        || m.summary.toLowerCase().includes(q)
        || m.projectName.toLowerCase().includes(q)
        || (m.tags || []).some((t) => t.toLowerCase().includes(q))
        || (m.entities || []).some((e) => e.toLowerCase().includes(q))
      ));
    }

    const total = items.length;
    const safeOffset = Math.max(0, Number(offset) || 0);
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const page = items.slice(safeOffset, safeOffset + safeLimit).map((m) => formatMemoryForView(m, ts));

    return {
      status: "ok",
      items: page,
      total,
      offset: safeOffset,
      limit: safeLimit,
      nextOffset: safeOffset + page.length < total ? safeOffset + page.length : null,
      skippedLocalOnlyCount,
    };
  }

  function retrieveForContext({
    query = "",
    recentMessages = [],
    workingContext = null,
    sessionId = "",
    isRemoteEndpoint = false,
  } = {}) {
    const settings = getSettings();
    const identity = getIdentity();
    const identityPrompt = buildIdentityPrompt(identity);

    if (!settings.contextInjectionEnabled) {
      return {
        identity,
        identityPrompt,
        items: [],
        promptBlock: "",
        budgetUsedTokens: 0,
        skippedLocalOnlyCount: 0,
        disabledReason: "context_injection_disabled",
      };
    }

    if (isRemoteEndpoint && !settings.allowRemoteMemoryContext) {
      return {
        identity,
        identityPrompt,
        items: [],
        promptBlock: "",
        budgetUsedTokens: 0,
        skippedLocalOnlyCount: 0,
        disabledReason: "remote_memory_context_disabled",
      };
    }

    const primaryQuery = cleanText(query || "", 1000);
    if (!primaryQuery) {
      return {
        identity,
        identityPrompt,
        items: [],
        promptBlock: "",
        budgetUsedTokens: 0,
        skippedLocalOnlyCount: 0,
      };
    }

    // Only append the immediately preceding user message if current query is a very short deictic follow-up
    // (e.g. "那用哪个？" / "continue" / "why?"), so unrelated questions never inherit stale context.
    let effectiveQuery = primaryQuery;
    if (primaryQuery.length <= 14 && Array.isArray(recentMessages) && recentMessages.length >= 2) {
      const prevUser = [...recentMessages].slice(0, -1).reverse().find((m) => m?.role === "user" && m.content);
      if (prevUser) {
        effectiveQuery = `${primaryQuery} ${cleanText(prevUser.content, 160)}`;
      }
    }

    const ts = now();
    const characterId = getCharacterId();
    const active = store.listMemories({ characterId, includeNonActive: false });
    const ftsScores = store.searchFts(effectiveQuery, { characterId, limit: 60 });

    const { ranked, skippedLocalOnlyCount } = rankMemories({
      memories: active,
      query: effectiveQuery,
      ftsScores,
      workingContext,
      sessionId,
      nowMs: ts,
      minRelevance: DEFAULT_MIN_RELEVANCE,
      includeArchived: false,
      isRemoteEndpoint,
    });

    const packed = packContextMemories(ranked, {
      tokenBudget: settings.contextTokenBudget,
      maxItems: settings.maxInjectedMemories,
    });

    if (packed.items.length) {
      // Only update lastAccessedAt; never inflate confidence/evidenceCount.
      store.markAccessed(packed.items.map((entry) => entry.memory.id), ts);
    }

    return {
      identity,
      identityPrompt,
      items: packed.items.map((entry) => ({
        ...formatMemoryForView(entry.memory, ts),
        retrievalScore: entry.score,
        scoreBreakdown: entry.breakdown,
      })),
      promptBlock: packed.promptBlock,
      budgetUsedTokens: packed.budgetUsedTokens,
      skippedLocalOnlyCount,
    };
  }

  function getSummary({ isRemoteEndpoint = false } = {}) {
    const ts = now();
    const characterId = getCharacterId();
    const identity = getIdentity();
    const settings = getSettings();
    const all = store.listMemories({ characterId, includeNonActive: true });

    let activeShallow = 0;
    let activeDeep = 0;
    let pinnedCount = 0;
    let localOnlyCount = 0;
    let archivedCount = 0;
    let supersededCount = 0;
    const categoryCounts = {};
    const projectCounts = {};

    for (const m of all) {
      if (m.status === "deleted") continue;
      if (m.status === "archived") { archivedCount += 1; continue; }
      if (m.status === "superseded") { supersededCount += 1; continue; }
      if (m.allowRemote === false) localOnlyCount += 1;
      if (m.pinned) pinnedCount += 1;
      if (m.layer === "deep") activeDeep += 1;
      else activeShallow += 1;
      categoryCounts[m.category] = (categoryCounts[m.category] || 0) + 1;
      if (m.projectName && (!isRemoteEndpoint || m.allowRemote !== false)) {
        projectCounts[m.projectName] = (projectCounts[m.projectName] || 0) + 1;
      }
    }

    const lastExtraction = store.getLastRun("extract", characterId);
    const lastConsolidation = store.getLastRun("consolidate", characterId);
    const llmExtractionsLastHour = store.countLlmRunsSince("extract", ts - 3_600_000, characterId);
    const llmConsolidationsLastDay = store.countLlmRunsSince("consolidate", ts - 86_400_000, characterId);

    return {
      status: "ok",
      schemaVersion: MEMORY_SCHEMA_VERSION,
      characterId: identity.id,
      characterName: identity.name,
      counts: {
        totalActive: activeShallow + activeDeep,
        shallow: activeShallow,
        deep: activeDeep,
        pinned: pinnedCount,
        localOnly: localOnlyCount,
        archived: archivedCount,
        superseded: supersededCount,
        suppressed: store.listSuppressions(characterId).length,
      },
      categories: categoryCounts,
      projects: projectCounts,
      settings,
      activity: {
        lastExtractionAt: lastExtraction?.createdAt ? new Date(lastExtraction.createdAt).toISOString() : null,
        lastConsolidationAt: lastConsolidation?.createdAt ? new Date(lastConsolidation.createdAt).toISOString() : null,
        llmExtractionsLastHour,
        llmConsolidationsLastDay,
      },
    };
  }

  function exportBundle(options = {}) {
    return store.exportBundle(options);
  }

  // Forward-compatible cross-device import hook (merge by memory ID + version).
  function importBundle(bundle, { importIdentity = false, importSettings = false } = {}) {
    if (!bundle || bundle.format !== "character-os-memory-bundle" || !Array.isArray(bundle.memories)) {
      return { status: "error", error: "Invalid Character OS memory bundle." };
    }
    const characterId = getCharacterId();
    let imported = 0;
    let skipped = 0;
    const ts = now();

    store.runInTransaction(() => {
      if (importIdentity && bundle.identity) {
        store.saveIdentity(bundle.identity, characterId);
      }
      if (importSettings && bundle.settings) {
        store.saveSettings(bundle.settings, characterId);
      }
      for (const item of bundle.memories) {
        if (!item || typeof item.id !== "string" || typeof item.content !== "string") {
          skipped += 1;
          continue;
        }
        const existing = store.getMemory(item.id);
        if (existing && (existing.version || 1) >= (item.version || 1)) {
          skipped += 1;
          continue;
        }
        const content = cleanText(item.content, MAX_CONTENT_CHARS);
        const validation = validateMemoryCandidate(content, {
          userExplicit: item.userExplicit === true,
          sourceType: normalizeSourceType(item.sourceType, item.userExplicit === true),
        });
        if (!validation.ok) {
          skipped += 1;
          continue;
        }
        const category = normalizeCategory(item.category);
        const layer = normalizeLayer(item.layer, { category, userExplicit: item.userExplicit === true });
        store.upsertMemory({
          id: item.id,
          characterId,
          layer,
          category,
          content,
          summary: cleanText(item.summary || "", MAX_SUMMARY_CHARS),
          subjectKey: normalizeSubjectKey(item.subjectKey || ""),
          tags: normalizeStringList(item.tags, { maxItems: MAX_TAGS, maxLength: 48, lowercase: true }),
          entities: normalizeStringList(item.entities, { maxItems: MAX_ENTITIES, maxLength: 64 }),
          projectId: cleanText(item.projectId || "", 80),
          projectName: cleanText(item.projectName || "", 120),
          sourceType: normalizeSourceType(item.sourceType, item.userExplicit === true),
          sourceSessionId: cleanText(item.sourceSessionId || "", 120),
          sourceEventRef: cleanText(item.sourceEventRef || "", 120),
          importance: clampUnit(item.importance, 0.6),
          confidence: clampUnit(item.confidence, 0.6),
          status: normalizeStatus(item.status),
          userExplicit: item.userExplicit === true,
          pinned: item.pinned === true,
          allowRemote: item.allowRemote !== false,
          evidenceCount: Math.max(1, Number(item.evidenceCount) || 1),
          relatedIds: normalizeStringList(item.relatedIds, { maxItems: 12, maxLength: 64 }),
          supersedesId: item.supersedesId || null,
          supersededById: item.supersededById || null,
          version: Math.max(1, Number(item.version) || 1),
          contentHash: item.contentHash || contentHash(content),
          expiresAt: item.expiresAt ?? null,
          createdAt: Number(item.createdAt) || ts,
          updatedAt: Number(item.updatedAt) || ts,
          lastAccessedAt: item.lastAccessedAt ?? null,
          lastConfirmedAt: item.lastConfirmedAt ?? ts,
        });
        imported += 1;
      }
      if (Array.isArray(bundle.suppressions)) {
        for (const sup of bundle.suppressions) {
          if (!sup || typeof sup.id !== "string") continue;
          store.addSuppression({
            id: sup.id,
            characterId,
            memoryId: sup.memoryId || "",
            contentHash: sup.contentHash || "",
            subjectKey: sup.subjectKey || "",
            tokens: Array.isArray(sup.tokens) ? sup.tokens : [],
            sourceSessionId: sup.sourceSessionId || "",
            reason: sup.reason || "imported",
            createdAt: Number(sup.createdAt) || ts,
          });
        }
      }
    });

    emitChange({ type: "memory-imported", imported, skipped });
    return { status: "ok", imported, skipped };
  }

  function subscribe(cb) {
    if (typeof cb !== "function") return () => {};
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  return {
    open,
    close,
    store,
    getCharacterId,
    getIdentity,
    updateIdentity,
    buildIdentityPrompt: () => buildIdentityPrompt(getIdentity()),
    getSettings,
    updateSettings,
    remember,
    updateMemory,
    forgetMemory,
    getMemory,
    searchMemories,
    searchMemoriesSync,
    listMemories,
    retrieveForContext,
    getSummary,
    exportBundle,
    importBundle,
    isSuppressed,
    subscribe,
    emitChange,
  };
}

module.exports = {
  createMemoryCore,
  inferSubjectKey,
  shouldPromoteToDeep,
};
