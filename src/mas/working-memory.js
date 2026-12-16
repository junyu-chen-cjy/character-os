"use strict";

const { boundedString, fail } = require("./domain");
const { redact } = require("./architecture");

const MAX_PRIVATE_ENTRIES = 24;
const MAX_TASK_NOTES = 16;
const MAX_KEY_LENGTH = 80;
const MAX_NOTE_LENGTH = 600;

function tokenize(text) {
  if (typeof text !== "string" || !text) return [];
  const lower = text.toLowerCase();
  const latin = lower.match(/[a-z0-9_.:-]{2,}/g) ?? [];
  const cjk = lower.match(/[\u4e00-\u9fff]{2,}|[\u4e00-\u9fff]/g) ?? [];
  return [...new Set([...latin, ...cjk])];
}

function relevanceScore(queryTokens, candidateText, tags = [], boost = 0) {
  if (!queryTokens.length) return boost;
  const hay = `${candidateText || ""} ${(tags || []).join(" ")}`.toLowerCase();
  let hits = 0;
  for (const token of queryTokens) {
    if (hay.includes(token)) hits += token.length >= 3 ? 2 : 1;
  }
  return hits + boost;
}

function ensureAgentMemory(agent) {
  if (!agent.workingMemory || typeof agent.workingMemory !== "object") {
    agent.workingMemory = { entries: [], updatedAt: null };
  }
  if (!Array.isArray(agent.workingMemory.entries)) agent.workingMemory.entries = [];
  return agent.workingMemory;
}

function ensureTaskMemory(harness) {
  if (!harness.taskMemory || typeof harness.taskMemory !== "object") {
    harness.taskMemory = {
      plan: [],
      notes: [],
      hypotheses: [],
      pendingChecks: [],
      updatedAt: null,
    };
  }
  return harness.taskMemory;
}

function upsertPrivateMemory(agent, spec, { key, content, tags = [], taskId = null, round = 0 }, at) {
  if (spec?.memoryPolicy?.working === false || spec?.contextPolicy?.privateState === false) {
    fail("PERMISSION_SCOPE");
  }
  const cleanKey = boundedString(key, MAX_KEY_LENGTH);
  const cleanContent = redact(boundedString(content, MAX_NOTE_LENGTH));
  const cleanTags = Array.isArray(tags)
    ? [...new Set(tags.slice(0, 8).map((t) => boundedString(String(t), 40)))]
    : [];
  const store = ensureAgentMemory(agent);
  const idx = store.entries.findIndex((item) => item.key === cleanKey);
  const record = {
    key: cleanKey,
    content: cleanContent,
    tags: cleanTags,
    taskId,
    round,
    updatedAt: at,
  };
  if (idx >= 0) {
    store.entries[idx] = record;
  } else {
    if (store.entries.length >= MAX_PRIVATE_ENTRIES) store.entries.shift();
    store.entries.push(record);
  }
  store.updatedAt = at;
  // Keep legacy privateState concise summary synchronized for backward compatibility
  // while never exposing it across agents.
  agent.privateState = store.entries
    .slice(-4)
    .map((e) => `${e.key}: ${e.content}`)
    .join("\n")
    .slice(0, 800);
  return structuredClone(record);
}

function deletePrivateMemory(agent, spec, key, at) {
  if (spec?.memoryPolicy?.working === false || spec?.contextPolicy?.privateState === false) {
    fail("PERMISSION_SCOPE");
  }
  const store = ensureAgentMemory(agent);
  const before = store.entries.length;
  store.entries = store.entries.filter((e) => e.key !== key);
  store.updatedAt = at;
  return store.entries.length < before;
}

function updateTaskWorkingMemory(harness, spec, patch, at) {
  if (spec?.memoryPolicy?.working === false) fail("PERMISSION_SCOPE");
  const mem = ensureTaskMemory(harness);
  if (Array.isArray(patch.plan)) {
    mem.plan = patch.plan.slice(0, 12).map((step) => redact(boundedString(String(step), 240)));
  }
  if (typeof patch.note === "string" && patch.note.trim()) {
    if (mem.notes.length >= MAX_TASK_NOTES) mem.notes.shift();
    mem.notes.push({ text: redact(boundedString(patch.note, MAX_NOTE_LENGTH)), round: patch.round ?? 0, at });
  }
  if (Array.isArray(patch.hypotheses)) {
    mem.hypotheses = patch.hypotheses.slice(0, 8).map((h) => redact(boundedString(String(h), 240)));
  }
  if (Array.isArray(patch.pendingChecks)) {
    mem.pendingChecks = patch.pendingChecks.slice(0, 8).map((c) => redact(boundedString(String(c), 240)));
  }
  mem.updatedAt = at;
  return structuredClone(mem);
}

function clearAgentWorkingMemory(agent) {
  agent.privateState = "";
  if (agent.workingMemory) {
    agent.workingMemory = { entries: [], updatedAt: null };
  }
}

// Retrieve partitioned, relevance-ranked memory across the 5 distinct scopes without
// dumping full historical logs or polluting user long-term memory.
async function retrieveWorkingMemory({
  run,
  agent,
  task,
  spec,
  harness,
  query = "",
  limits = {},
  memoryCore = null,
  isRemoteEndpoint = true,
}) {
  const maxPrivate = limits.maxPrivate ?? 6;
  const maxShared = limits.maxShared ?? 8;
  const maxDecisions = limits.maxDecisions ?? 6;
  const maxLongTerm = limits.maxLongTerm ?? 4;

  const queryBasis = [query, task.input, task.assignment?.goal, agent.goal].filter(Boolean).join(" ");
  const queryTokens = tokenize(queryBasis);

  const allowPrivate = spec?.memoryPolicy?.working !== false && spec?.contextPolicy?.privateState !== false;
  const allowBlackboard = spec?.contextPolicy?.blackboard !== false;

  // 1. Agent private working memory (strictly isolated to agent.id)
  const privateStore = allowPrivate ? ensureAgentMemory(agent) : { entries: [] };
  const rankedPrivate = privateStore.entries
    .map((entry, idx) => ({
      entry,
      score: relevanceScore(queryTokens, `${entry.key} ${entry.content}`, entry.tags, idx * 0.1),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxPrivate)
    .map(({ entry }) => ({
      key: entry.key,
      content: entry.content,
      tags: entry.tags,
      round: entry.round,
    }));

  // 2. Current task working memory (scoped to this task)
  const taskMem = spec?.memoryPolicy?.working !== false && harness
    ? ensureTaskMemory(harness)
    : { plan: [], notes: [], hypotheses: [], pendingChecks: [] };
  const currentTaskMemory = {
    plan: [...taskMem.plan],
    recentNotes: taskMem.notes.slice(-6).map((n) => ({ round: n.round, text: n.text })),
    hypotheses: [...taskMem.hypotheses],
    pendingChecks: [...taskMem.pendingChecks],
  };

  // 3. Project shared knowledge (authorized current Blackboard entries & artifacts)
  const explicitIds = new Set([
    ...(run.hybrid ? task.assignment.inputs : []),
    ...task.dependsOn.flatMap((id) => run.graph.tasks.find((t) => t.id === id)?.outputRefs ?? []),
    ...(harness?.awaitedTaskIds ?? []).flatMap((id) => run.graph.tasks.find((t) => t.id === id)?.outputRefs ?? []),
    ...(harness?.pinnedEvidenceRefs ?? []),
  ]);
  const projectShared = [];
  const organizationEvidence = [];
  if (allowBlackboard) {
    const activeEntries = run.blackboard.filter((e) => e.current !== false);
    for (const entry of activeEntries) {
      if (run.hybrid && entry.taskId!==task.id && !explicitIds.has(entry.id)) continue;
      const isOrgDecision = entry.type === "decision" || entry.type === "finding" || entry.verification === "verified";
      const pinnedBoost = explicitIds.has(entry.id) ? 10 : 0;
      const verifiedBoost = entry.verification === "verified" ? 4 : 0;
      const score = relevanceScore(queryTokens, `${entry.type} ${entry.claim} ${entry.body}`, [], pinnedBoost + verifiedBoost);
      if (pinnedBoost === 0 && query && score <= 0) continue;
      const summary = {
        id: entry.id,
        authorId: entry.authorId,
        taskId: entry.taskId,
        type: entry.type,
        claim: entry.claim,
        verification: entry.verification,
        refs: entry.refs,
        artifactId: entry.artifactId,
        body: redact(entry.body),
        pinned: explicitIds.has(entry.id),
        _score: score,
      };
      if (isOrgDecision) organizationEvidence.push(summary);
      else projectShared.push(summary);
    }
  }
  projectShared.sort((a, b) => b._score - a._score);
  organizationEvidence.sort((a, b) => b._score - a._score);
  const trimScore = ({ _score, ...rest }) => rest;

  // 5. User long-term memory (READ-ONLY via existing Memory Core, strictly gated by memoryPolicy.longTerm === "read")
  // Temporary MAS agents NEVER auto-write intermediate discussions or failed attempts into user long-term memory.
  let userLongTerm = [];
  if (spec?.memoryPolicy?.longTerm === "read" && memoryCore && typeof memoryCore.searchMemories === "function") {
    const allowRemote = !isRemoteEndpoint || memoryCore.getSettings?.()?.allowRemoteMemoryContext !== false;
    if (allowRemote) {
      const searchQuery = (query || task.assignment?.goal || task.input || "").slice(0, 240);
      if (searchQuery.trim()) {
        try {
          const found = await memoryCore.searchMemories({
            query: searchQuery,
            layer: "all",
            limit: maxLongTerm,
            isRemoteEndpoint,
            sessionId: `mas:${run.id}:${agent.id}`,
          });
          userLongTerm = (found?.items ?? [])
            .filter((m) => !isRemoteEndpoint || m.allowRemote !== false)
            .slice(0, maxLongTerm)
            .map((m) => ({
              id: m.id,
              layer: m.layer,
              category: m.category,
              summary: m.summary ? redact(m.summary) : undefined,
              content: redact(m.content),
              readOnly: true,
            }));
        } catch {
          userLongTerm = [];
        }
      }
    }
  }

  return {
    agentPrivate: {
      legacyNote: allowPrivate && agent.privateState && !privateStore.entries.length ? redact(agent.privateState) : undefined,
      entries: rankedPrivate,
      totalEntries: privateStore.entries.length,
    },
    taskWorking: currentTaskMemory,
    projectShared: projectShared.slice(0, maxShared).map(trimScore),
    organizationEvidence: organizationEvidence.slice(0, maxDecisions).map(trimScore),
    userLongTerm,
  };
}

module.exports = {
  MAX_PRIVATE_ENTRIES,
  MAX_TASK_NOTES,
  tokenize,
  ensureAgentMemory,
  ensureTaskMemory,
  upsertPrivateMemory,
  deletePrivateMemory,
  updateTaskWorkingMemory,
  clearAgentWorkingMemory,
  retrieveWorkingMemory,
};
