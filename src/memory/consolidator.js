"use strict";

const { randomUUID } = require("node:crypto");
const { streamReply: defaultStreamReply } = require("../chat-provider");
const { createCharacterObserver } = require("../telemetry/character-api");
const {
  SOURCE_PRIORITY,
  MAX_TAGS,
  MAX_ENTITIES,
  createRevisionId,
  cleanText,
  normalizeStringList,
  tokenSimilarity,
  isLocalEndpointUrl,
} = require("./schema");
const { detectSensitiveContent, detectPromptInjection } = require("./safety");
const { computeFreshness, isMemoryExpired } = require("./retrieval");
const { shouldPromoteToDeep } = require("./core");

const AUTO_CONSOLIDATE_INTERVAL_MS = 12 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const CONSOLIDATE_SYSTEM_PROMPT = [
  "You are a conservative memory consolidator for Character OS.",
  "Given a cluster of older short-term (L1 shallow) memory notes on the same project/topic, produce ONE concise, accurate summary memory (<= 240 chars) preserving key facts and decisions without inventing new claims.",
  'Return ONLY a JSON object: {"content":"...","layer":"shallow|deep","category":"project|experience|decision|plan","importance":0.7}',
  "Use layer='deep' ONLY if the cluster establishes durable project background or long-term decisions. Otherwise keep layer='shallow'.",
].join("\n");

function parseJsonObjectFromModel(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function createMemoryConsolidator({
  memoryCore,
  telemetry = null,
  streamReplyFn = defaultStreamReply,
  now = Date.now,
} = {}) {
  if (!memoryCore) throw new Error("createMemoryConsolidator requires memoryCore");

  let running = false;

  function canUseLlmForConsolidation(settings, modelConfig) {
    if (!settings.consolidationEnabled) return false;
    if (!modelConfig || !modelConfig.endpoint || !modelConfig.model) return false;
    if (settings.maxConsolidationCallsPerDay <= 0) return false;
    const isRemote = !isLocalEndpointUrl(modelConfig.endpoint);
    if (isRemote && !settings.allowRemoteMemoryContext) return false;
    const recentCount = memoryCore.store.countLlmRunsSince("consolidate", now() - DAY_MS);
    return recentCount < settings.maxConsolidationCallsPerDay;
  }

  async function runConsolidation({ force = false, modelConfig = null } = {}) {
    if (running) return { status: "skipped", reason: "already_running" };
    const settings = memoryCore.getSettings();
    if (!force && !settings.consolidationEnabled) {
      return { status: "skipped", reason: "consolidation_disabled" };
    }

    const ts = now();
    if (!force) {
      const last = memoryCore.store.getLastRun("consolidate");
      if (last && (ts - last.createdAt) < AUTO_CONSOLIDATE_INTERVAL_MS) {
        return { status: "skipped", reason: "cooldown" };
      }
    }

    running = true;
    let promotedCount = 0;
    let archivedCount = 0;
    let mergedCount = 0;
    let summarizedCount = 0;
    let usedLlm = false;

    try {
      const characterId = memoryCore.getCharacterId();
      const active = memoryCore.store.listMemories({ characterId, includeNonActive: false })
        .filter(m => !m.sourceEventRef?.startsWith("experience-v1/"));
      const touchedIds = new Set();

      // Step 1: Deterministic expiry/archival of stale L1 shallow memories (never pinned, never L2).
      for (const mem of active) {
        if (mem.layer !== "shallow" || mem.pinned) continue;
        const freshness = computeFreshness(mem, ts);
        const ageDays = (ts - (mem.lastConfirmedAt || mem.updatedAt || mem.createdAt)) / DAY_MS;
        if (isMemoryExpired(mem, ts) || (ageDays >= 21 && freshness <= 0.14)) {
          const archived = {
            ...mem,
            status: "archived",
            version: mem.version + 1,
            updatedAt: ts,
          };
          memoryCore.store.upsertMemory(archived, {
            id: createRevisionId(),
            memoryId: mem.id,
            version: archived.version,
            previousContent: mem.content,
            newContent: mem.content,
            previousLayer: mem.layer,
            newLayer: mem.layer,
            previousStatus: mem.status,
            newStatus: "archived",
            reason: "shallow_decay_archived",
            sourceType: "consolidation_summary",
            changedAt: ts,
          });
          archivedCount += 1;
          touchedIds.add(mem.id);
        }
      }

      // Step 2: Promote corroborated L1 shallow memories to L2 deep.
      for (const mem of active) {
        if (touchedIds.has(mem.id)) continue;
        if (mem.layer === "shallow" && shouldPromoteToDeep(mem)) {
          const promoted = {
            ...mem,
            layer: "deep",
            expiresAt: null,
            version: mem.version + 1,
            updatedAt: ts,
          };
          memoryCore.store.upsertMemory(promoted, {
            id: createRevisionId(),
            memoryId: mem.id,
            version: promoted.version,
            previousContent: mem.content,
            newContent: mem.content,
            previousLayer: "shallow",
            newLayer: "deep",
            previousStatus: mem.status,
            newStatus: mem.status,
            reason: "consolidated_evidence_promotion",
            sourceType: "consolidation_summary",
            changedAt: ts,
          });
          promotedCount += 1;
          touchedIds.add(mem.id);
        }
      }

      // Step 3: Merge near-duplicate active memories (preserving explicit facts & never deleting history).
      const refreshedActive = memoryCore.store.listMemories({ characterId, includeNonActive: false })
        .filter(m => !m.sourceEventRef?.startsWith("experience-v1/"));
      const retired = new Set();
      for (let i = 0; i < refreshedActive.length; i += 1) {
        const a = refreshedActive[i];
        if (retired.has(a.id)) continue;
        for (let j = i + 1; j < refreshedActive.length; j += 1) {
          const b = refreshedActive[j];
          if (retired.has(b.id)) continue;
          if (retired.has(a.id)) break;
          if (a.category !== b.category || a.layer !== b.layer) continue;
          const sim = tokenSimilarity(a.content, b.content);
          if (sim < 0.80) continue;

          // Keep the stronger memory; NEVER let model_inferred replace user_explicit.
          const prioA = (SOURCE_PRIORITY[a.sourceType] || 1) * 10 + (a.pinned ? 5 : 0);
          const prioB = (SOURCE_PRIORITY[b.sourceType] || 1) * 10 + (b.pinned ? 5 : 0);
          const aWins = prioA !== prioB ? prioA > prioB : a.updatedAt >= b.updatedAt;
          const keeper = memoryCore.store.getMemory(aWins ? a.id : b.id);
          const loser = aWins ? b : a;

          if (loser.userExplicit) {
            continue;
          }

          const distinctSession = Boolean(
            keeper.sourceSessionId && loser.sourceSessionId && keeper.sourceSessionId !== loser.sourceSessionId,
          );
          const mergedKeeper = {
            ...keeper,
            tags: normalizeStringList([...(keeper.tags || []), ...(loser.tags || [])], { maxItems: MAX_TAGS, maxLength: 48, lowercase: true }),
            entities: normalizeStringList([...(keeper.entities || []), ...(loser.entities || [])], { maxItems: MAX_ENTITIES, maxLength: 64 }),
            relatedIds: normalizeStringList([...(keeper.relatedIds || []), loser.id], { maxItems: 12, maxLength: 64 }),
            pinned: keeper.pinned || loser.pinned,
            allowRemote: keeper.allowRemote && loser.allowRemote,
            evidenceCount: keeper.evidenceCount + (distinctSession ? 1 : 0),
            importance: Math.max(keeper.importance, loser.importance),
            confidence: Math.max(keeper.confidence, loser.confidence),
            version: keeper.version + 1,
            updatedAt: ts,
          };
          const retiredLoser = {
            ...loser,
            status: "superseded",
            supersededById: keeper.id,
            version: loser.version + 1,
            updatedAt: ts,
          };
          memoryCore.store.runInTransaction(() => {
            memoryCore.store.upsertMemory(mergedKeeper, {
              id: createRevisionId(),
              memoryId: keeper.id,
              version: mergedKeeper.version,
              previousContent: keeper.content,
              newContent: mergedKeeper.content,
              previousLayer: keeper.layer,
              newLayer: mergedKeeper.layer,
              previousStatus: keeper.status,
              newStatus: mergedKeeper.status,
              reason: `consolidated_merge_with:${loser.id}`,
              sourceType: "consolidation_summary",
              changedAt: ts,
            });
            memoryCore.store.upsertMemory(retiredLoser, {
              id: createRevisionId(),
              memoryId: loser.id,
              version: retiredLoser.version,
              previousContent: loser.content,
              newContent: keeper.content,
              previousLayer: loser.layer,
              newLayer: keeper.layer,
              previousStatus: loser.status,
              newStatus: "superseded",
              reason: `merged_into:${keeper.id}`,
              sourceType: "consolidation_summary",
              changedAt: ts,
            });
          });
          retired.add(loser.id);
          mergedCount += 1;
        }
      }

      // Step 4: Optional LLM compression for large clusters of older L1 shallow project memories.
      if (canUseLlmForConsolidation(settings, modelConfig)) {
        const isRemote = !isLocalEndpointUrl(modelConfig.endpoint);
        const remaining = memoryCore.store.listMemories({ characterId, includeNonActive: false })
        .filter(m => !m.sourceEventRef?.startsWith("experience-v1/"));
        const byProject = new Map();
        for (const mem of remaining) {
          if (mem.layer !== "shallow" || mem.pinned || mem.userExplicit || !mem.projectName) continue;
          if (isRemote && mem.allowRemote === false) continue; // Strict local-only privacy boundary
          if ((ts - mem.updatedAt) < 3 * DAY_MS) continue;
          const key = mem.projectName.toLowerCase();
          const list = byProject.get(key) || [];
          list.push(mem);
          byProject.set(key, list);
        }

        // Compress at most 1 project cluster per consolidation run to keep cost minimal.
        for (const [, cluster] of byProject) {
          if (cluster.length < 4) continue;
          const sample = cluster.slice(0, 6);
          const observer = telemetry
            ? createCharacterObserver(telemetry, {
              sessionId: `memory-consolidate:${sample[0].projectName}`,
              model: modelConfig.model,
              effort: "",
            })
            : undefined;
          const inputText = sample
            .map((m, idx) => `${idx + 1}. [${m.category}] ${m.content}`)
            .join("\n");
          try {
            const res = await streamReplyFn({
              endpoint: modelConfig.endpoint,
              model: modelConfig.model,
              apiKey: modelConfig.apiKey || "",
              messages: [
                { role: "system", content: CONSOLIDATE_SYSTEM_PROMPT },
                { role: "user", content: `Project: ${sample[0].projectName}\nNotes:\n${inputText}` },
              ],
              signal: AbortSignal.timeout(20_000),
              telemetry: observer,
            });
            usedLlm = true;
            const parsed = parseJsonObjectFromModel(res?.content || "");
            const summaryContent = cleanText(parsed?.content || "", 280);
            if (summaryContent
                && !detectSensitiveContent(summaryContent).blocked
                && !detectPromptInjection(summaryContent).detected) {
              const savedSummary = memoryCore.remember({
                content: summaryContent,
                layer: parsed?.layer === "deep" ? "deep" : "shallow",
                category: parsed?.category || "project",
                projectName: sample[0].projectName,
                entities: normalizeStringList(sample.flatMap((m) => m.entities || []), { maxItems: 10, maxLength: 64 }),
                tags: normalizeStringList(["consolidated", ...sample.flatMap((m) => m.tags || [])], { maxItems: 8, maxLength: 40, lowercase: true }),
                relatedIds: sample.map((m) => m.id),
                sourceType: "consolidation_summary",
                userExplicit: false,
                allowRemote: sample.every((m) => m.allowRemote !== false),
                importance: parsed?.importance ?? 0.72,
                confidence: 0.78,
              });
              if (savedSummary.status === "ok" && savedSummary.memory && ["created", "merged", "superseded", "deduplicated"].includes(savedSummary.action)) {
                for (const oldMem of sample) {
                  if (oldMem.id === savedSummary.memory.id) continue;
                  memoryCore.store.upsertMemory({
                    ...oldMem,
                    status: "archived",
                    supersededById: savedSummary.memory.id,
                    version: oldMem.version + 1,
                    updatedAt: ts,
                  }, {
                    id: createRevisionId(),
                    memoryId: oldMem.id,
                    version: oldMem.version + 1,
                    previousContent: oldMem.content,
                    newContent: savedSummary.memory.content,
                    previousLayer: oldMem.layer,
                    newLayer: savedSummary.memory.layer,
                    previousStatus: oldMem.status,
                    newStatus: "archived",
                    reason: `summarized_into:${savedSummary.memory.id}`,
                    sourceType: "consolidation_summary",
                    changedAt: ts,
                  });
                  archivedCount += 1;
                }
                summarizedCount += 1;
              }
            }
          } catch {}
          break;
        }
      }

      memoryCore.store.recordRun({
        id: `run_${randomUUID().replace(/-/g, "")}`,
        kind: "consolidate",
        sessionId: "",
        usedLlm,
        model: usedLlm ? (modelConfig?.model || "") : "",
        itemsCreated: summarizedCount,
        itemsUpdated: promotedCount + mergedCount,
        itemsArchived: archivedCount,
        status: "ok",
        detail: `promoted=${promotedCount},merged=${mergedCount},archived=${archivedCount},summarized=${summarizedCount}`,
        createdAt: ts,
      });

      if (promotedCount || mergedCount || archivedCount || summarizedCount) {
        memoryCore.emitChange({
          type: "memory-consolidated",
          promotedCount,
          mergedCount,
          archivedCount,
          summarizedCount,
        });
      }

      return {
        status: "ok",
        usedLlm,
        promotedCount,
        mergedCount,
        archivedCount,
        summarizedCount,
      };
    } finally {
      running = false;
    }
  }

  return {
    runConsolidation,
    maybeAutoConsolidate: (options = {}) => runConsolidation({ ...options, force: false }),
  };
}

module.exports = { createMemoryConsolidator };
