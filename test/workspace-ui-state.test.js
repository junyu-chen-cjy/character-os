"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createWorkspaceUiState, defaultState } = require("../src/workspace-ui-state");

test("persists and restores Workspace view, scrollByView, telemetry range, chart mode, and filters", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-os-ws-ui-"));
  const filePath = path.join(dir, "workspace-ui-state.json");
  try {
    const store = createWorkspaceUiState({ filePath, debounceMs: 0 });
    assert.deepEqual(store.get(), defaultState());

    store.update({
      view: "telemetry",
      scrollByView: { telemetry: 340, overview: 120 },
      telemetry: {
        range: "7d",
        chartMode: "cumulative",
        filters: { client: "antigravity-desktop", model: "gemini-4-neon-xhigh", effort: "xhigh", sessionId: "abc123", projectId: "proj1" },
      },
    }, { immediate: true });

    // Reopen fresh instance (simulates app restart / window recreate)
    const reopened = createWorkspaceUiState({ filePath, debounceMs: 0 });
    const restored = reopened.get();
    assert.equal(restored.view, "telemetry");
    assert.equal(restored.scrollByView.telemetry, 340);
    assert.equal(restored.scrollByView.overview, 120);
    assert.equal(restored.telemetry.range, "7d");
    assert.equal(restored.telemetry.chartMode, "cumulative");
    assert.deepEqual(restored.telemetry.filters, {
      client: "antigravity-desktop",
      model: "gemini-4-neon-xhigh",
      effort: "xhigh",
      sessionId: "abc123",
      projectId: "proj1",
    });

    for (const range of ["5m", "6h"]) {
      reopened.update({ telemetry: { range } }, { immediate: true });
      assert.equal(createWorkspaceUiState({ filePath, debounceMs: 0 }).get().telemetry.range, range);
    }

    // Invalid view or corrupted fields fall back safely without wiping valid persisted data
    reopened.update({ view: "nonexistent-tab", scrollByView: { telemetry: -50 }, telemetry: { range: "99y", chartMode: "pie" } }, { immediate: true });
    assert.equal(reopened.get().view, "telemetry");
    assert.equal(reopened.get().scrollByView.telemetry, 0);
    assert.equal(reopened.get().telemetry.range, "6h");
    assert.equal(reopened.get().telemetry.chartMode, "cumulative");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("falls back to overview cleanly when persisted file is corrupt", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-os-ws-ui-bad-"));
  const filePath = path.join(dir, "workspace-ui-state.json");
  try {
    fs.writeFileSync(filePath, "{not valid json", "utf8");
    const store = createWorkspaceUiState({ filePath, debounceMs: 0 });
    assert.equal(store.get().view, "overview");
    assert.equal(store.get().telemetry.range, "1h");
    assert.equal(store.get().telemetry.chartMode, "interval");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
