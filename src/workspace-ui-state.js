"use strict";

const fs = require("node:fs");
const path = require("node:path");

const VALID_VIEWS = new Set(["overview", "sessions", "projects", "quotas", "telemetry", "memory"]);
const VALID_RANGES = new Set(["1m", "5m", "1h", "6h", "1d", "7d", "30d"]);
const VALID_CHART_MODES = new Set(["interval", "cumulative"]);
const FILTER_KEYS = ["client", "model", "effort", "sessionId", "projectId"];

function defaultState() {
  return {
    view: "overview",
    scrollByView: {
      overview: 0,
      sessions: 0,
      projects: 0,
      quotas: 0,
      telemetry: 0,
      memory: 0,
    },
    telemetry: {
      range: "1h",
      chartMode: "interval",
      filters: {
        client: "",
        model: "",
        effort: "",
        sessionId: "",
        projectId: "",
      },
    },
  };
}

function clampScroll(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100_000, Math.round(n));
}

function sanitizeFilter(value) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 160);
}

function normalizeState(raw, base = defaultState()) {
  const next = {
    view: base.view,
    scrollByView: { ...base.scrollByView },
    telemetry: {
      range: base.telemetry.range,
      chartMode: base.telemetry.chartMode,
      filters: { ...base.telemetry.filters },
    },
  };
  if (!raw || typeof raw !== "object") return next;

  if (typeof raw.view === "string" && VALID_VIEWS.has(raw.view)) {
    next.view = raw.view;
  }
  if (raw.scrollByView && typeof raw.scrollByView === "object") {
    for (const view of VALID_VIEWS) {
      if (Object.prototype.hasOwnProperty.call(raw.scrollByView, view)) {
        next.scrollByView[view] = clampScroll(raw.scrollByView[view]);
      }
    }
  }
  if (raw.telemetry && typeof raw.telemetry === "object") {
    if (typeof raw.telemetry.range === "string" && VALID_RANGES.has(raw.telemetry.range)) {
      next.telemetry.range = raw.telemetry.range;
    }
    if (typeof raw.telemetry.chartMode === "string" && VALID_CHART_MODES.has(raw.telemetry.chartMode)) {
      next.telemetry.chartMode = raw.telemetry.chartMode;
    }
    if (raw.telemetry.filters && typeof raw.telemetry.filters === "object") {
      for (const key of FILTER_KEYS) {
        if (Object.prototype.hasOwnProperty.call(raw.telemetry.filters, key)) {
          next.telemetry.filters[key] = sanitizeFilter(raw.telemetry.filters[key]);
        }
      }
    }
  }
  return next;
}

function cloneState(state) {
  return {
    view: state.view,
    scrollByView: { ...state.scrollByView },
    telemetry: {
      range: state.telemetry.range,
      chartMode: state.telemetry.chartMode,
      filters: { ...state.telemetry.filters },
    },
  };
}

function createWorkspaceUiState(options = {}) {
  const filePath = options.filePath || null;
  const fsApi = options.fs || fs;
  const debounceMs = Number.isFinite(options.debounceMs) ? options.debounceMs : 200;
  let state = defaultState();
  let saveTimer = null;
  let dirty = false;

  if (filePath) {
    try {
      if (fsApi.existsSync(filePath)) {
        const parsed = JSON.parse(fsApi.readFileSync(filePath, "utf8"));
        state = normalizeState(parsed, state);
      }
    } catch {}
  }

  function writeNow() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!filePath || !dirty) return;
    dirty = false;
    try {
      fsApi.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.tmp`;
      fsApi.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
      fsApi.renameSync(tmp, filePath);
    } catch {}
  }

  function scheduleWrite() {
    if (!filePath) return;
    if (debounceMs <= 0) {
      writeNow();
      return;
    }
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(writeNow, debounceMs);
    if (typeof saveTimer.unref === "function") saveTimer.unref();
  }

  function get() {
    return cloneState(state);
  }

  function update(patch, { immediate = false } = {}) {
    const next = normalizeState(patch, state);
    if (JSON.stringify(next) !== JSON.stringify(state)) {
      state = next;
      dirty = true;
      if (immediate) writeNow();
      else scheduleWrite();
    } else if (immediate && dirty) {
      writeNow();
    }
    return cloneState(state);
  }

  function flush() {
    writeNow();
  }

  return { get, update, flush };
}

module.exports = {
  VALID_VIEWS,
  VALID_RANGES,
  VALID_CHART_MODES,
  FILTER_KEYS,
  defaultState,
  normalizeState,
  createWorkspaceUiState,
};
