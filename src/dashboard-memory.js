"use strict";

// Workspace Memory View (Graphite minimal surface).
// Default UI exposes only search, layer filter (All / Deep / Shallow),
// memory content, updated time, and Edit / Pin / Local-only / Delete controls.
// All technical fields (source, confidence, freshness, decay weight, evidence,
// version, tags, entities, revisions) stay collapsed inside <details>.

(function initWorkspaceMemory(root) {
  const STRINGS = {
    en: {
      searchPlaceholder: "Search memories…",
      filterAll: "All",
      filterDeep: "Deep (L2)",
      filterShallow: "Shallow (L1)",
      addMemory: "Add memory",
      consolidate: "Consolidate",
      exportMemories: "Export",
      consolidating: "Consolidating…",
      consolidatedSummary: "Maintenance done: {promoted} promoted, {merged} merged, {archived} archived.",
      exportSaved: "Exported memory bundle.",
      exportCancelled: "",
      empty: "No matching memories yet. Ask Character OS to remember preferences or project context in chat, or add one here.",
      addPlaceholder: "Concise preference, fact, habit, or short-term project note…",
      layerDeep: "Deep (L2)",
      layerShallow: "Shallow (L1)",
      localOnlyLabel: "Local only (do not send to remote models)",
      save: "Save",
      cancel: "Cancel",
      edit: "Edit",
      pin: "Pin",
      unpin: "Unpin",
      pinnedBadge: "Pinned",
      localOnlyBadge: "Local only",
      markLocalOnly: "Local only",
      allowRemote: "Allow remote",
      del: "Delete",
      confirmDel: "Confirm delete",
      detailsSummary: "Technical details",
      fieldSource: "Source",
      fieldCategory: "Category",
      fieldConfidence: "Confidence",
      fieldImportance: "Importance",
      fieldFreshness: "Freshness",
      fieldWeight: "Weight",
      fieldEvidence: "Evidence",
      fieldVersion: "Version",
      fieldProject: "Project",
      fieldTags: "Tags",
      fieldEntities: "Entities",
      source_user_explicit: "User explicit",
      source_agent_observed: "Agent observed",
      source_consolidation_summary: "Consolidated summary",
      source_model_inferred: "Model inferred",
      updatedAtPrefix: "Updated ",
      loadError: "Unable to load memories.",
      actionError: "Memory update failed.",
      countLabel: "{n} memories",
    },
    zh: {
      searchPlaceholder: "搜索记忆…",
      filterAll: "全部",
      filterDeep: "深层记忆",
      filterShallow: "浅层记忆",
      addMemory: "添加记忆",
      consolidate: "整理巩固",
      exportMemories: "导出",
      consolidating: "整理中…",
      consolidatedSummary: "整理完成：升级 {promoted} 条，合并 {merged} 条，归档 {archived} 条。",
      exportSaved: "已导出本地记忆包。",
      exportCancelled: "",
      empty: "暂无匹配的记忆。可在聊天中直接让角色记住偏好或项目背景，也可以在此手动添加。",
      addPlaceholder: "输入简洁的长期偏好、事实、工作习惯或短期项目计划…",
      layerDeep: "深层 (L2)",
      layerShallow: "浅层 (L1)",
      localOnlyLabel: "仅本机保留（不发送给远程模型）",
      save: "保存",
      cancel: "取消",
      edit: "编辑",
      pin: "固定",
      unpin: "取消固定",
      pinnedBadge: "已固定",
      localOnlyBadge: "仅本地",
      markLocalOnly: "设为仅本地",
      allowRemote: "允许远程",
      del: "删除",
      confirmDel: "确认删除",
      detailsSummary: "技术详情",
      fieldSource: "来源",
      fieldCategory: "类别",
      fieldConfidence: "置信度",
      fieldImportance: "重要性",
      fieldFreshness: "新鲜度",
      fieldWeight: "综合权重",
      fieldEvidence: "证据数",
      fieldVersion: "版本",
      fieldProject: "关联项目",
      fieldTags: "标签",
      fieldEntities: "相关实体",
      source_user_explicit: "用户明确陈述",
      source_agent_observed: "Agent 实际结果",
      source_consolidation_summary: "历史总结巩固",
      source_model_inferred: "模型推断",
      updatedAtPrefix: "更新于 ",
      loadError: "暂时无法读取记忆列表。",
      actionError: "操作失败，请重试。",
      countLabel: "共 {n} 条",
    },
  };

  let active = false;
  let lang = "en";
  let layerFilter = "all";
  let searchQuery = "";
  let items = [];
  let total = 0;
  let editingId = null;
  let confirmingDeleteId = null;
  let addingOpen = false;
  let busy = false;
  let statusMessage = "";
  let searchTimer = null;
  let bound = false;

  function t(key) {
    const pack = String(lang || "en").startsWith("zh") ? STRINGS.zh : STRINGS.en;
    return pack[key] ?? STRINGS.en[key] ?? key;
  }

  function formatTime(ms) {
    if (!Number.isFinite(ms)) return "";
    try {
      const d = new Date(ms);
      return d.toLocaleString(String(lang || "en").startsWith("zh") ? "zh-CN" : "en-US", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return "";
    }
  }

  function getPanel() {
    return document.getElementById("wsMemoryPanel");
  }

  async function callMemory(type, payload = {}) {
    if (!window.dashboardAPI || typeof window.dashboardAPI.workspaceAction !== "function") {
      return { status: "error", error: "Workspace API unavailable." };
    }
    return window.dashboardAPI.workspaceAction({ type, ...payload });
  }

  async function refresh() {
    if (!active) return;
    const res = await callMemory("memory-list", {
      layer: layerFilter,
      search: searchQuery,
      status: "active",
      limit: 60,
      offset: 0,
    });
    if (res && res.status === "ok") {
      items = Array.isArray(res.items) ? res.items : [];
      total = Number(res.total) || items.length;
    } else {
      statusMessage = res?.error || t("loadError");
    }
    render();
  }

  function bindEventsOnce() {
    if (bound) return;
    const panel = getPanel();
    if (!panel) return;
    bound = true;

    const searchInput = panel.querySelector("[data-memory='search']");
    if (searchInput) {
      searchInput.addEventListener("input", (event) => {
        searchQuery = event.target.value || "";
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => { void refresh(); }, 160);
      });
    }

    const filterGroup = panel.querySelector("[data-memory='filters']");
    if (filterGroup) {
      filterGroup.addEventListener("click", (event) => {
        const btn = event.target.closest("[data-memory-layer]");
        if (!btn) return;
        const next = btn.getAttribute("data-memory-layer");
        if (next && next !== layerFilter) {
          layerFilter = next;
          statusMessage = "";
          void refresh();
        }
      });
    }

    panel.querySelector("[data-memory='addToggle']")?.addEventListener("click", () => {
      addingOpen = !addingOpen;
      statusMessage = "";
      render();
      if (addingOpen) {
        panel.querySelector("[data-memory='addContent']")?.focus();
      }
    });

    panel.querySelector("[data-memory='addCancel']")?.addEventListener("click", () => {
      addingOpen = false;
      render();
    });

    panel.querySelector("[data-memory='addForm']")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy) return;
      const textEl = panel.querySelector("[data-memory='addContent']");
      const layerEl = panel.querySelector("[data-memory='addLayer']");
      const localOnlyEl = panel.querySelector("[data-memory='addLocalOnly']");
      const content = String(textEl?.value || "").trim();
      if (!content) return;
      busy = true;
      statusMessage = "";
      try {
        const res = await callMemory("memory-create", {
          content,
          layer: layerEl?.value === "shallow" ? "shallow" : "deep",
          allowRemote: !(localOnlyEl?.checked),
        });
        if (res?.status === "ok") {
          if (textEl) textEl.value = "";
          if (localOnlyEl) localOnlyEl.checked = false;
          addingOpen = false;
          await refresh();
        } else {
          statusMessage = res?.error || t("actionError");
          render();
        }
      } finally {
        busy = false;
      }
    });

    panel.querySelector("[data-memory='consolidate']")?.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      statusMessage = t("consolidating");
      render();
      try {
        const res = await callMemory("memory-consolidate");
        if (res?.status === "ok") {
          statusMessage = t("consolidatedSummary")
            .replace("{promoted}", String(res.promotedCount || 0))
            .replace("{merged}", String(res.mergedCount || 0))
            .replace("{archived}", String(res.archivedCount || 0));
          await refresh();
        } else {
          statusMessage = res?.error || t("actionError");
          render();
        }
      } finally {
        busy = false;
      }
    });

    panel.querySelector("[data-memory='export']")?.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await callMemory("memory-export");
        if (res?.status === "ok" && !res.cancelled) {
          statusMessage = t("exportSaved");
        } else if (res?.status === "error") {
          statusMessage = res.error || t("actionError");
        }
        render();
      } finally {
        busy = false;
      }
    });

    if (typeof window.dashboardAPI?.onMemoryUpdated === "function") {
      window.dashboardAPI.onMemoryUpdated(() => {
        if (active && !editingId) void refresh();
      });
    }
  }

  function renderMemoryCard(item) {
    const card = document.createElement("article");
    card.className = "memory-item";
    card.dataset.memoryId = item.id;

    if (editingId === item.id) {
      const form = document.createElement("form");
      form.className = "memory-edit-form";

      const textarea = document.createElement("textarea");
      textarea.className = "memory-textarea";
      textarea.rows = 3;
      textarea.maxLength = 600;
      textarea.value = item.content;

      const editBar = document.createElement("div");
      editBar.className = "memory-edit-bar";

      const layerSel = document.createElement("select");
      layerSel.className = "ui-btn quiet";
      layerSel.add(new Option(t("layerDeep"), "deep"));
      layerSel.add(new Option(t("layerShallow"), "shallow"));
      layerSel.value = item.layer === "shallow" ? "shallow" : "deep";

      const localWrap = document.createElement("label");
      localWrap.className = "memory-check";
      const localCheck = document.createElement("input");
      localCheck.type = "checkbox";
      localCheck.checked = item.allowRemote === false;
      const localSpan = document.createElement("span");
      localSpan.textContent = t("localOnlyBadge");
      localWrap.append(localCheck, localSpan);

      const btnGroup = document.createElement("div");
      btnGroup.className = "memory-card-actions";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "ui-btn quiet";
      cancelBtn.textContent = t("cancel");
      cancelBtn.addEventListener("click", () => {
        editingId = null;
        void refresh();
      });
      const saveBtn = document.createElement("button");
      saveBtn.type = "submit";
      saveBtn.className = "ui-btn primary";
      saveBtn.textContent = t("save");
      btnGroup.append(cancelBtn, saveBtn);

      editBar.append(layerSel, localWrap, btnGroup);
      form.append(textarea, editBar);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const nextText = textarea.value.trim();
        if (!nextText) return;
        const res = await callMemory("memory-update", {
          id: item.id,
          content: nextText,
          layer: layerSel.value,
          allowRemote: !localCheck.checked,
        });
        if (res?.status === "ok") {
          editingId = null;
          statusMessage = "";
          await refresh();
        } else {
          statusMessage = res?.error || t("actionError");
          render();
        }
      });

      card.append(form);
      return card;
    }

    const body = document.createElement("p");
    body.className = "memory-content";
    body.textContent = item.content;

    const foot = document.createElement("div");
    foot.className = "memory-meta-row";

    const meta = document.createElement("div");
    meta.className = "memory-badges";

    const layerBadge = document.createElement("span");
    layerBadge.className = `memory-pill is-${item.layer === "deep" ? "deep" : "shallow"}`;
    layerBadge.textContent = item.layer === "deep" ? t("layerDeep") : t("layerShallow");
    meta.append(layerBadge);

    if (item.pinned) {
      const pinBadge = document.createElement("span");
      pinBadge.className = "memory-pill is-pinned";
      pinBadge.textContent = t("pinnedBadge");
      meta.append(pinBadge);
    }

    if (item.allowRemote === false) {
      const localBadge = document.createElement("span");
      localBadge.className = "memory-pill is-local";
      localBadge.textContent = t("localOnlyBadge");
      meta.append(localBadge);
    }

    const timeEl = document.createElement("span");
    timeEl.className = "memory-time";
    timeEl.textContent = `${t("updatedAtPrefix")}${formatTime(item.updatedAt)}`;
    meta.append(timeEl);

    const actions = document.createElement("div");
    actions.className = "memory-card-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "ui-btn quiet";
    editBtn.textContent = t("edit");
    editBtn.addEventListener("click", () => {
      editingId = item.id;
      confirmingDeleteId = null;
      render();
    });

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "ui-btn quiet";
    pinBtn.textContent = item.pinned ? t("unpin") : t("pin");
    pinBtn.addEventListener("click", async () => {
      const res = await callMemory("memory-update", { id: item.id, pinned: !item.pinned });
      if (res?.status === "ok") await refresh();
      else { statusMessage = res?.error || t("actionError"); render(); }
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = confirmingDeleteId === item.id ? "ui-btn danger" : "ui-btn quiet";
    delBtn.textContent = confirmingDeleteId === item.id ? t("confirmDel") : t("del");
    delBtn.addEventListener("click", async () => {
      if (confirmingDeleteId !== item.id) {
        confirmingDeleteId = item.id;
        render();
        return;
      }
      const res = await callMemory("memory-delete", { id: item.id });
      confirmingDeleteId = null;
      if (res?.status === "ok") await refresh();
      else { statusMessage = res?.error || t("actionError"); render(); }
    });

    actions.append(editBtn, pinBtn, delBtn);
    foot.append(meta, actions);

    // Technical fields remain collapsed by default to keep the frontend calm and focused.
    const details = document.createElement("details");
    details.className = "memory-tech-details";
    const summary = document.createElement("summary");
    summary.textContent = t("detailsSummary");

    const grid = document.createElement("dl");
    grid.className = "memory-tech-grid";
    const pairs = [
      [t("fieldSource"), t(`source_${item.sourceType}`) || item.sourceType],
      [t("fieldCategory"), item.category || "other"],
      [t("fieldConfidence"), `${Math.round((Number(item.confidence) || 0) * 100)}%`],
      [t("fieldImportance"), `${Math.round((Number(item.importance) || 0) * 100)}%`],
      [t("fieldFreshness"), `${Math.round((Number(item.freshness) || 0) * 100)}%`],
      [t("fieldWeight"), `${Math.round((Number(item.effectiveWeight) || 0) * 100)}%`],
      [t("fieldEvidence"), String(item.evidenceCount || 1)],
      [t("fieldVersion"), `v${item.version || 1}`],
    ];
    if (item.projectName) pairs.push([t("fieldProject"), item.projectName]);
    if (Array.isArray(item.tags) && item.tags.length) pairs.push([t("fieldTags"), item.tags.join(", ")]);
    if (Array.isArray(item.entities) && item.entities.length) pairs.push([t("fieldEntities"), item.entities.join(", ")]);

    for (const [k, v] of pairs) {
      const wrap = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      wrap.append(dt, dd);
      grid.append(wrap);
    }

    const remoteToggle = document.createElement("button");
    remoteToggle.type = "button";
    remoteToggle.className = "ui-btn quiet memory-remote-btn";
    remoteToggle.textContent = item.allowRemote === false ? t("allowRemote") : t("markLocalOnly");
    remoteToggle.addEventListener("click", async () => {
      const res = await callMemory("memory-update", { id: item.id, allowRemote: item.allowRemote === false });
      if (res?.status === "ok") await refresh();
    });

    details.append(summary, grid, remoteToggle);
    card.append(body, foot, details);
    return card;
  }

  function render() {
    const panel = getPanel();
    if (!panel) return;
    panel.hidden = !active;
    if (!active) return;

    const searchInput = panel.querySelector("[data-memory='search']");
    if (searchInput) searchInput.placeholder = t("searchPlaceholder");

    for (const btn of panel.querySelectorAll("[data-memory-layer]")) {
      const layer = btn.getAttribute("data-memory-layer");
      btn.classList.toggle("is-active", layer === layerFilter);
      btn.textContent = layer === "deep" ? t("filterDeep") : layer === "shallow" ? t("filterShallow") : t("filterAll");
    }

    const addBtn = panel.querySelector("[data-memory='addToggle']");
    if (addBtn) addBtn.textContent = t("addMemory");
    const consBtn = panel.querySelector("[data-memory='consolidate']");
    if (consBtn) consBtn.textContent = t("consolidate");
    const expBtn = panel.querySelector("[data-memory='export']");
    if (expBtn) expBtn.textContent = t("exportMemories");

    const addForm = panel.querySelector("[data-memory='addForm']");
    if (addForm) addForm.hidden = !addingOpen;
    const addContent = panel.querySelector("[data-memory='addContent']");
    if (addContent) addContent.placeholder = t("addPlaceholder");
    const addLayer = panel.querySelector("[data-memory='addLayer']");
    if (addLayer && addLayer.options.length >= 2) {
      addLayer.options[0].textContent = t("layerDeep");
      addLayer.options[1].textContent = t("layerShallow");
    }
    const addLocalLabel = panel.querySelector("[data-memory='addLocalLabel']");
    if (addLocalLabel) addLocalLabel.textContent = t("localOnlyLabel");
    const addCancel = panel.querySelector("[data-memory='addCancel']");
    if (addCancel) addCancel.textContent = t("cancel");
    const addSave = panel.querySelector("[data-memory='addSave']");
    if (addSave) addSave.textContent = t("save");

    const countEl = panel.querySelector("[data-memory='count']");
    if (countEl) countEl.textContent = t("countLabel").replace("{n}", String(total));

    const statusEl = panel.querySelector("[data-memory='status']");
    if (statusEl) {
      statusEl.hidden = !statusMessage;
      statusEl.textContent = statusMessage;
    }

    const listEl = panel.querySelector("[data-memory='list']");
    if (!listEl) return;
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "note memory-empty";
      empty.textContent = t("empty");
      listEl.replaceChildren(empty);
      return;
    }
    listEl.replaceChildren(...items.map(renderMemoryCard));
  }

  function show(nextActive, nextLang) {
    const languageChanged = Boolean(nextLang && nextLang !== lang);
    lang = nextLang || lang;
    bindEventsOnce();
    const becameActive = Boolean(nextActive) && !active;
    active = Boolean(nextActive);
    if (!active) {
      render();
      return;
    }
    if (becameActive) {
      statusMessage = "";
      confirmingDeleteId = null;
      void refresh();
    } else if (languageChanged && !editingId) {
      render();
    }
  }

  root.workspaceMemory = { show, refresh };
})(globalThis);
