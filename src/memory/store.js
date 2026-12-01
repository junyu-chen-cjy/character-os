"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  MEMORY_SCHEMA_VERSION,
  DEFAULT_IDENTITY,
  DEFAULT_MEMORY_SETTINGS,
  createCharacterId,
  normalizeIdentityInput,
  normalizeMemorySettings,
  extractSearchTokens,
} = require("./schema");

function parseJsonSafe(raw, fallback) {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function hydrateMemoryRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    characterId: row.character_id,
    layer: row.layer,
    category: row.category,
    content: row.content,
    summary: row.summary || "",
    subjectKey: row.subject_key || "",
    tags: parseJsonSafe(row.tags_json, []),
    entities: parseJsonSafe(row.entities_json, []),
    projectId: row.project_id || "",
    projectName: row.project_name || "",
    sourceType: row.source_type,
    sourceSessionId: row.source_session_id || "",
    sourceEventRef: row.source_event_ref || "",
    importance: Number(row.importance),
    confidence: Number(row.confidence),
    status: row.status,
    userExplicit: row.user_explicit === 1,
    pinned: row.pinned === 1,
    allowRemote: row.allow_remote !== 0,
    evidenceCount: Number(row.evidence_count) || 1,
    relatedIds: parseJsonSafe(row.related_ids_json, []),
    supersedesId: row.supersedes_id || null,
    supersededById: row.superseded_by_id || null,
    version: Number(row.version) || 1,
    contentHash: row.content_hash || "",
    expiresAt: row.expires_at != null ? Number(row.expires_at) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    lastAccessedAt: row.last_accessed_at != null ? Number(row.last_accessed_at) : null,
    lastConfirmedAt: row.last_confirmed_at != null ? Number(row.last_confirmed_at) : null,
  };
}

function hydrateCharacterRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    persona: row.persona,
    speakingStyle: row.speaking_style,
    userRelationship: row.user_relationship,
    principles: parseJsonSafe(row.principles_json, []),
    version: Number(row.version) || 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function hydrateRevisionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    memoryId: row.memory_id,
    version: Number(row.version) || 1,
    previousContent: row.previous_content || "",
    newContent: row.new_content || "",
    previousLayer: row.previous_layer || "",
    newLayer: row.new_layer || "",
    previousStatus: row.previous_status || "",
    newStatus: row.new_status || "",
    reason: row.reason || "",
    sourceType: row.source_type || "",
    changedAt: Number(row.changed_at),
  };
}

function hydrateSuppressionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    characterId: row.character_id,
    memoryId: row.memory_id || "",
    contentHash: row.content_hash || "",
    subjectKey: row.subject_key || "",
    tokens: parseJsonSafe(row.tokens_json, []),
    sourceSessionId: row.source_session_id || "",
    reason: row.reason || "",
    createdAt: Number(row.created_at),
  };
}

function escapeFtsTerm(term) {
  const cleaned = String(term || "").replace(/["\u0000-\u001F]/g, " ").trim();
  if (!cleaned) return "";
  return `"${cleaned}"`;
}

function createMemoryStore({ directory, filePath, now = Date.now, onError = () => {} } = {}) {
  let db = null;
  let stmts = null;
  let txDepth = 0;
  let defaultCharacterId = null;
  let dbFilePath = filePath || (directory ? path.join(directory, "memory.sqlite") : ":memory:");

  function open() {
    if (db) return true;
    try {
      const { DatabaseSync } = require("node:sqlite");
      if (dbFilePath !== ":memory:") {
        fs.mkdirSync(path.dirname(dbFilePath), { recursive: true, mode: 0o700 });
      }
      db = new DatabaseSync(dbFilePath);
      if (dbFilePath !== ":memory:" && process.platform !== "win32") {
        try { fs.chmodSync(dbFilePath, 0o600); } catch {}
      }
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        PRAGMA busy_timeout = 250;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS characters (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          persona TEXT NOT NULL,
          speaking_style TEXT NOT NULL,
          user_relationship TEXT NOT NULL,
          principles_json TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS memory_settings (
          character_id TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS memories (
          id TEXT PRIMARY KEY,
          character_id TEXT NOT NULL,
          layer TEXT NOT NULL,
          category TEXT NOT NULL,
          content TEXT NOT NULL,
          summary TEXT NOT NULL DEFAULT '',
          subject_key TEXT NOT NULL DEFAULT '',
          tags_json TEXT NOT NULL DEFAULT '[]',
          entities_json TEXT NOT NULL DEFAULT '[]',
          project_id TEXT NOT NULL DEFAULT '',
          project_name TEXT NOT NULL DEFAULT '',
          source_type TEXT NOT NULL,
          source_session_id TEXT NOT NULL DEFAULT '',
          source_event_ref TEXT NOT NULL DEFAULT '',
          importance REAL NOT NULL,
          confidence REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          user_explicit INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          allow_remote INTEGER NOT NULL DEFAULT 1,
          evidence_count INTEGER NOT NULL DEFAULT 1,
          related_ids_json TEXT NOT NULL DEFAULT '[]',
          supersedes_id TEXT,
          superseded_by_id TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          content_hash TEXT NOT NULL DEFAULT '',
          expires_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          last_accessed_at INTEGER,
          last_confirmed_at INTEGER,
          FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_memories_char_status_layer ON memories(character_id, status, layer);
        CREATE INDEX IF NOT EXISTS idx_memories_char_subject ON memories(character_id, subject_key);
        CREATE INDEX IF NOT EXISTS idx_memories_char_hash ON memories(character_id, content_hash);
        CREATE INDEX IF NOT EXISTS idx_memories_char_updated ON memories(character_id, updated_at DESC);

        CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
          memory_id UNINDEXED,
          character_id UNINDEXED,
          content,
          summary,
          tags_text,
          entities_text,
          project_name,
          subject_key,
          tokenize = 'unicode61'
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts_trigram USING fts5(
          memory_id UNINDEXED,
          character_id UNINDEXED,
          content,
          summary,
          tags_text,
          entities_text,
          project_name,
          tokenize = 'trigram'
        );

        CREATE TABLE IF NOT EXISTS memory_revisions (
          id TEXT PRIMARY KEY,
          memory_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          previous_content TEXT NOT NULL DEFAULT '',
          new_content TEXT NOT NULL DEFAULT '',
          previous_layer TEXT NOT NULL DEFAULT '',
          new_layer TEXT NOT NULL DEFAULT '',
          previous_status TEXT NOT NULL DEFAULT '',
          new_status TEXT NOT NULL DEFAULT '',
          reason TEXT NOT NULL DEFAULT '',
          source_type TEXT NOT NULL DEFAULT '',
          changed_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_revisions_memory ON memory_revisions(memory_id, version DESC);

        CREATE TABLE IF NOT EXISTS memory_suppressions (
          id TEXT PRIMARY KEY,
          character_id TEXT NOT NULL,
          memory_id TEXT NOT NULL DEFAULT '',
          content_hash TEXT NOT NULL DEFAULT '',
          subject_key TEXT NOT NULL DEFAULT '',
          tokens_json TEXT NOT NULL DEFAULT '[]',
          source_session_id TEXT NOT NULL DEFAULT '',
          reason TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_suppressions_char_hash ON memory_suppressions(character_id, content_hash);
        CREATE INDEX IF NOT EXISTS idx_suppressions_char_subject ON memory_suppressions(character_id, subject_key);

        CREATE TABLE IF NOT EXISTS memory_runs (
          id TEXT PRIMARY KEY,
          character_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          session_id TEXT NOT NULL DEFAULT '',
          used_llm INTEGER NOT NULL DEFAULT 0,
          model TEXT NOT NULL DEFAULT '',
          items_created INTEGER NOT NULL DEFAULT 0,
          items_updated INTEGER NOT NULL DEFAULT 0,
          items_archived INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'ok',
          detail TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_runs_char_kind_at ON memory_runs(character_id, kind, created_at DESC);
      `);

      stmts = {
        getMeta: db.prepare("SELECT value FROM meta WHERE key = ?"),
        setMeta: db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)"),
        getCharacter: db.prepare("SELECT * FROM characters WHERE id = ?"),
        getFirstCharacter: db.prepare("SELECT * FROM characters ORDER BY created_at ASC LIMIT 1"),
        upsertCharacter: db.prepare(`
          INSERT OR REPLACE INTO characters
          (id, name, persona, speaking_style, user_relationship, principles_json, version, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        getSettings: db.prepare("SELECT payload_json, version, updated_at FROM memory_settings WHERE character_id = ?"),
        upsertSettings: db.prepare(`
          INSERT OR REPLACE INTO memory_settings (character_id, payload_json, version, updated_at)
          VALUES (?, ?, ?, ?)
        `),
        getMemory: db.prepare("SELECT * FROM memories WHERE id = ?"),
        insertMemory: db.prepare(`
          INSERT OR REPLACE INTO memories (
            id, character_id, layer, category, content, summary, subject_key,
            tags_json, entities_json, project_id, project_name,
            source_type, source_session_id, source_event_ref,
            importance, confidence, status, user_explicit, pinned, allow_remote,
            evidence_count, related_ids_json, supersedes_id, superseded_by_id,
            version, content_hash, expires_at, created_at, updated_at, last_accessed_at, last_confirmed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        deleteFtsUnicode: db.prepare("DELETE FROM memories_fts WHERE memory_id = ?"),
        insertFtsUnicode: db.prepare(`
          INSERT INTO memories_fts (memory_id, character_id, content, summary, tags_text, entities_text, project_name, subject_key)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `),
        deleteFtsTrigram: db.prepare("DELETE FROM memories_fts_trigram WHERE memory_id = ?"),
        insertFtsTrigram: db.prepare(`
          INSERT INTO memories_fts_trigram (memory_id, character_id, content, summary, tags_text, entities_text, project_name)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `),
        searchFtsUnicode: db.prepare(`
          SELECT memory_id, bm25(memories_fts) AS rank
          FROM memories_fts
          WHERE character_id = ? AND memories_fts MATCH ?
          ORDER BY rank ASC
          LIMIT ?
        `),
        searchFtsTrigram: db.prepare(`
          SELECT memory_id, bm25(memories_fts_trigram) AS rank
          FROM memories_fts_trigram
          WHERE character_id = ? AND memories_fts_trigram MATCH ?
          ORDER BY rank ASC
          LIMIT ?
        `),
        listActiveByChar: db.prepare(`
          SELECT * FROM memories
          WHERE character_id = ? AND status = 'active'
          ORDER BY pinned DESC, updated_at DESC
        `),
        listAllByChar: db.prepare(`
          SELECT * FROM memories
          WHERE character_id = ? AND status != 'deleted'
          ORDER BY pinned DESC, updated_at DESC
        `),
        listByHash: db.prepare(`
          SELECT * FROM memories
          WHERE character_id = ? AND content_hash = ? AND status = 'active'
          ORDER BY updated_at DESC
        `),
        listBySubjectKey: db.prepare(`
          SELECT * FROM memories
          WHERE character_id = ? AND subject_key = ? AND status = 'active'
          ORDER BY updated_at DESC
        `),
        touchAccessed: db.prepare("UPDATE memories SET last_accessed_at = ? WHERE id = ?"),
        insertRevision: db.prepare(`
          INSERT INTO memory_revisions (
            id, memory_id, version, previous_content, new_content,
            previous_layer, new_layer, previous_status, new_status,
            reason, source_type, changed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        listRevisions: db.prepare(`
          SELECT * FROM memory_revisions
          WHERE memory_id = ?
          ORDER BY version DESC, changed_at DESC
          LIMIT ?
        `),
        allRevisionsForChar: db.prepare(`
          SELECT r.* FROM memory_revisions r
          INNER JOIN memories m ON m.id = r.memory_id
          WHERE m.character_id = ? AND m.status != 'deleted'
          ORDER BY r.changed_at DESC
          LIMIT 2000
        `),
        insertSuppression: db.prepare(`
          INSERT OR REPLACE INTO memory_suppressions (
            id, character_id, memory_id, content_hash, subject_key, tokens_json, source_session_id, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        listSuppressions: db.prepare(`
          SELECT * FROM memory_suppressions
          WHERE character_id = ?
          ORDER BY created_at DESC
          LIMIT 500
        `),
        deleteSuppressionsByHash: db.prepare("DELETE FROM memory_suppressions WHERE character_id = ? AND content_hash = ?"),
        deleteSuppressionsBySubject: db.prepare("DELETE FROM memory_suppressions WHERE character_id = ? AND subject_key = ?"),
        insertRun: db.prepare(`
          INSERT INTO memory_runs (
            id, character_id, kind, session_id, used_llm, model,
            items_created, items_updated, items_archived, status, detail, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        countLlmRunsSince: db.prepare(`
          SELECT COUNT(*) AS cnt FROM memory_runs
          WHERE character_id = ? AND kind = ? AND used_llm = 1 AND created_at >= ?
        `),
        lastRunByKind: db.prepare(`
          SELECT * FROM memory_runs
          WHERE character_id = ? AND kind = ?
          ORDER BY created_at DESC
          LIMIT 1
        `),
        listRecentRuns: db.prepare(`
          SELECT * FROM memory_runs
          WHERE character_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `),
      };

      const schemaMeta = stmts.getMeta.get("schema_version");
      if (!schemaMeta) {
        stmts.setMeta.run("schema_version", String(MEMORY_SCHEMA_VERSION));
      }

      ensureDefaultCharacter();
      return true;
    } catch (err) {
      try { db?.close(); } catch {}
      db = null;
      stmts = null;
      onError(err);
      return false;
    }
  }

  function ensureOpen() {
    if (!db) open();
    if (!db || !stmts) throw new Error("Memory store is unavailable.");
  }

  function runInTransaction(fn) {
    ensureOpen();
    if (txDepth > 0) {
      txDepth += 1;
      try {
        return fn();
      } finally {
        txDepth -= 1;
      }
    }
    txDepth = 1;
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    } finally {
      txDepth = 0;
    }
  }

  function ensureDefaultCharacter() {
    const metaChar = stmts.getMeta.get("default_character_id")?.value;
    if (metaChar) {
      const row = stmts.getCharacter.get(metaChar);
      if (row) {
        defaultCharacterId = row.id;
        return hydrateCharacterRow(row);
      }
    }
    const existing = stmts.getFirstCharacter.get();
    if (existing) {
      defaultCharacterId = existing.id;
      stmts.setMeta.run("default_character_id", existing.id);
      return hydrateCharacterRow(existing);
    }
    const ts = now();
    const id = createCharacterId();
    const identity = normalizeIdentityInput(DEFAULT_IDENTITY, DEFAULT_IDENTITY);
    stmts.upsertCharacter.run(
      id,
      identity.name,
      identity.persona,
      identity.speakingStyle,
      identity.userRelationship,
      JSON.stringify(identity.principles),
      1,
      ts,
      ts,
    );
    stmts.upsertSettings.run(id, JSON.stringify(DEFAULT_MEMORY_SETTINGS), 1, ts);
    stmts.setMeta.run("default_character_id", id);
    defaultCharacterId = id;
    return hydrateCharacterRow(stmts.getCharacter.get(id));
  }

  function getCharacterId() {
    ensureOpen();
    if (!defaultCharacterId) ensureDefaultCharacter();
    return defaultCharacterId;
  }

  function getIdentity(characterId = getCharacterId()) {
    ensureOpen();
    const row = stmts.getCharacter.get(characterId);
    return row ? hydrateCharacterRow(row) : ensureDefaultCharacter();
  }

  function saveIdentity(patch = {}, characterId = getCharacterId()) {
    ensureOpen();
    const current = getIdentity(characterId);
    const normalized = normalizeIdentityInput(patch, current);
    const ts = now();
    const nextVersion = (current.version || 1) + 1;
    stmts.upsertCharacter.run(
      current.id,
      normalized.name,
      normalized.persona,
      normalized.speakingStyle,
      normalized.userRelationship,
      JSON.stringify(normalized.principles),
      nextVersion,
      current.createdAt || ts,
      ts,
    );
    return getIdentity(current.id);
  }

  function getSettings(characterId = getCharacterId()) {
    ensureOpen();
    const row = stmts.getSettings.get(characterId);
    // Version one is the untouched install-time default. Preserve all user edits.
    if (!row || row.version === 1) return { ...DEFAULT_MEMORY_SETTINGS };
    return normalizeMemorySettings(parseJsonSafe(row.payload_json, {}), DEFAULT_MEMORY_SETTINGS);
  }

  function saveSettings(patch = {}, characterId = getCharacterId()) {
    ensureOpen();
    const row = stmts.getSettings.get(characterId);
    const current = getSettings(characterId);
    const next = normalizeMemorySettings(patch, current);
    const nextVersion = (Number(row?.version) || 0) + 1;
    stmts.upsertSettings.run(characterId, JSON.stringify(next), nextVersion, now());
    return next;
  }

  function syncFtsEntry(memory) {
    stmts.deleteFtsUnicode.run(memory.id);
    stmts.deleteFtsTrigram.run(memory.id);
    if (memory.status !== "active") return;
    const tagsText = Array.isArray(memory.tags) ? memory.tags.join(" ") : "";
    const entitiesText = Array.isArray(memory.entities) ? memory.entities.join(" ") : "";
    stmts.insertFtsUnicode.run(
      memory.id,
      memory.characterId,
      memory.content,
      memory.summary || "",
      tagsText,
      entitiesText,
      memory.projectName || "",
      memory.subjectKey || "",
    );
    stmts.insertFtsTrigram.run(
      memory.id,
      memory.characterId,
      memory.content,
      memory.summary || "",
      tagsText,
      entitiesText,
      memory.projectName || "",
    );
  }

  function upsertMemory(memory, revision = null) {
    return runInTransaction(() => {
      stmts.insertMemory.run(
        memory.id,
        memory.characterId,
        memory.layer,
        memory.category,
        memory.content,
        memory.summary || "",
        memory.subjectKey || "",
        JSON.stringify(memory.tags || []),
        JSON.stringify(memory.entities || []),
        memory.projectId || "",
        memory.projectName || "",
        memory.sourceType,
        memory.sourceSessionId || "",
        memory.sourceEventRef || "",
        memory.importance,
        memory.confidence,
        memory.status,
        memory.userExplicit ? 1 : 0,
        memory.pinned ? 1 : 0,
        memory.allowRemote === false ? 0 : 1,
        memory.evidenceCount || 1,
        JSON.stringify(memory.relatedIds || []),
        memory.supersedesId || null,
        memory.supersededById || null,
        memory.version || 1,
        memory.contentHash || "",
        memory.expiresAt ?? null,
        memory.createdAt,
        memory.updatedAt,
        memory.lastAccessedAt ?? null,
        memory.lastConfirmedAt ?? null,
      );
      syncFtsEntry(memory);
      if (revision) {
        stmts.insertRevision.run(
          revision.id,
          revision.memoryId,
          revision.version,
          revision.previousContent || "",
          revision.newContent || "",
          revision.previousLayer || "",
          revision.newLayer || "",
          revision.previousStatus || "",
          revision.newStatus || "",
          revision.reason || "",
          revision.sourceType || "",
          revision.changedAt,
        );
      }
      return hydrateMemoryRow(stmts.getMemory.get(memory.id));
    });
  }

  function getMemory(id) {
    ensureOpen();
    return hydrateMemoryRow(stmts.getMemory.get(id));
  }

  function listMemories({ characterId = getCharacterId(), includeNonActive = false } = {}) {
    ensureOpen();
    const rows = includeNonActive
      ? stmts.listAllByChar.all(characterId)
      : stmts.listActiveByChar.all(characterId);
    return rows.map(hydrateMemoryRow);
  }

  function findActiveByHash(hash, characterId = getCharacterId()) {
    ensureOpen();
    if (!hash) return [];
    return stmts.listByHash.all(characterId, hash).map(hydrateMemoryRow);
  }

  function findActiveBySubjectKey(subjectKey, characterId = getCharacterId()) {
    ensureOpen();
    if (!subjectKey) return [];
    return stmts.listBySubjectKey.all(characterId, subjectKey).map(hydrateMemoryRow);
  }

  function searchFts(queryText, { characterId = getCharacterId(), limit = 40 } = {}) {
    ensureOpen();
    const rawTokens = extractSearchTokens(queryText);
    const scores = new Map();

    // 1. Unicode61 FTS match (great for English / identifiers / space-separated words)
    const unicodeTerms = rawTokens
      .filter((t) => t.length >= 2)
      .slice(0, 14)
      .map(escapeFtsTerm)
      .filter(Boolean);
    if (unicodeTerms.length > 0) {
      try {
        const rows = stmts.searchFtsUnicode.all(characterId, unicodeTerms.join(" OR "), limit);
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i];
          // bm25() in SQLite FTS5 is negative (more negative = better match)
          const bm = Number.isFinite(row.rank) ? Math.min(1, 1 / (1 + Math.exp(row.rank * 0.25))) : (1 - i / Math.max(1, rows.length));
          scores.set(row.memory_id, Math.max(scores.get(row.memory_id) || 0, Math.max(0.25, bm)));
        }
      } catch {}
    }

    // 2. Trigram FTS match (great for CJK substrings of length >= 3)
    const trigramTerms = rawTokens
      .filter((t) => t.length >= 3)
      .slice(0, 14)
      .map(escapeFtsTerm)
      .filter(Boolean);
    if (trigramTerms.length > 0) {
      try {
        const rows = stmts.searchFtsTrigram.all(characterId, trigramTerms.join(" OR "), limit);
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i];
          const rankScore = Math.max(0.3, 1 - (i * 0.03));
          scores.set(row.memory_id, Math.max(scores.get(row.memory_id) || 0, rankScore));
        }
      } catch {}
    }

    return scores;
  }

  function markAccessed(ids, ts = now()) {
    ensureOpen();
    if (!Array.isArray(ids) || !ids.length) return;
    runInTransaction(() => {
      for (const id of ids) {
        if (typeof id === "string" && id) stmts.touchAccessed.run(ts, id);
      }
    });
  }

  function listRevisions(memoryId, limit = 20) {
    ensureOpen();
    return stmts.listRevisions.all(memoryId, limit).map(hydrateRevisionRow);
  }

  function addSuppression(suppression) {
    ensureOpen();
    stmts.insertSuppression.run(
      suppression.id,
      suppression.characterId,
      suppression.memoryId || "",
      suppression.contentHash || "",
      suppression.subjectKey || "",
      JSON.stringify(suppression.tokens || []),
      suppression.sourceSessionId || "",
      suppression.reason || "",
      suppression.createdAt,
    );
    return suppression;
  }

  function listSuppressions(characterId = getCharacterId()) {
    ensureOpen();
    return stmts.listSuppressions.all(characterId).map(hydrateSuppressionRow);
  }

  function clearSuppressionForExplicit({ characterId = getCharacterId(), contentHash = "", subjectKey = "" } = {}) {
    ensureOpen();
    runInTransaction(() => {
      if (contentHash) stmts.deleteSuppressionsByHash.run(characterId, contentHash);
      if (subjectKey) stmts.deleteSuppressionsBySubject.run(characterId, subjectKey);
    });
  }

  function recordRun(run) {
    ensureOpen();
    stmts.insertRun.run(
      run.id,
      run.characterId || getCharacterId(),
      run.kind,
      run.sessionId || "",
      run.usedLlm ? 1 : 0,
      run.model || "",
      run.itemsCreated || 0,
      run.itemsUpdated || 0,
      run.itemsArchived || 0,
      run.status || "ok",
      run.detail || "",
      run.createdAt || now(),
    );
  }

  function countLlmRunsSince(kind, sinceMs, characterId = getCharacterId()) {
    ensureOpen();
    return Number(stmts.countLlmRunsSince.get(characterId, kind, sinceMs)?.cnt) || 0;
  }

  function getLastRun(kind, characterId = getCharacterId()) {
    ensureOpen();
    const row = stmts.lastRunByKind.get(characterId, kind);
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      sessionId: row.session_id,
      usedLlm: row.used_llm === 1,
      model: row.model,
      itemsCreated: Number(row.items_created) || 0,
      itemsUpdated: Number(row.items_updated) || 0,
      itemsArchived: Number(row.items_archived) || 0,
      status: row.status,
      detail: row.detail,
      createdAt: Number(row.created_at),
    };
  }

  function listRecentRuns(limit = 20, characterId = getCharacterId()) {
    ensureOpen();
    return stmts.listRecentRuns.all(characterId, limit).map((row) => ({
      id: row.id,
      kind: row.kind,
      sessionId: row.session_id,
      usedLlm: row.used_llm === 1,
      model: row.model,
      itemsCreated: Number(row.items_created) || 0,
      itemsUpdated: Number(row.items_updated) || 0,
      itemsArchived: Number(row.items_archived) || 0,
      status: row.status,
      detail: row.detail,
      createdAt: Number(row.created_at),
    }));
  }

  function getMeta(key) {
    ensureOpen();
    return stmts.getMeta.get(key)?.value ?? null;
  }

  function setMeta(key, value) {
    ensureOpen();
    stmts.setMeta.run(key, String(value));
  }

  function exportBundle({ characterId = getCharacterId(), includeNonActive = true } = {}) {
    ensureOpen();
    const identity = getIdentity(characterId);
    const settings = getSettings(characterId);
    const memories = listMemories({ characterId, includeNonActive });
    const revisions = stmts.allRevisionsForChar.all(characterId).map(hydrateRevisionRow);
    const suppressions = listSuppressions(characterId);
    return {
      format: "character-os-memory-bundle",
      schemaVersion: MEMORY_SCHEMA_VERSION,
      exportedAt: new Date(now()).toISOString(),
      characterId: identity.id,
      identity,
      settings,
      memories,
      revisions,
      suppressions,
    };
  }

  function close() {
    if (!db) return;
    try { db.close(); } catch {}
    db = null;
    stmts = null;
  }

  return {
    open,
    close,
    getFilePath: () => dbFilePath,
    getCharacterId,
    getIdentity,
    saveIdentity,
    getSettings,
    saveSettings,
    upsertMemory,
    getMemory,
    listMemories,
    findActiveByHash,
    findActiveBySubjectKey,
    searchFts,
    markAccessed,
    listRevisions,
    addSuppression,
    listSuppressions,
    clearSuppressionForExplicit,
    recordRun,
    countLlmRunsSince,
    getLastRun,
    listRecentRuns,
    getMeta,
    setMeta,
    exportBundle,
    runInTransaction,
  };
}

module.exports = { createMemoryStore };
