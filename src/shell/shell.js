"use strict";

(function initCharacterShell() {
  const host = window.characterShell;

  const MODULES = [
    {
      id: "chat",
      zh: "聊天",
      en: "Chat",
      icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H6.2L2.5 14V4.5a1 1 0 0 1 1-1Z"/></svg>',
    },
    {
      id: "workspace",
      zh: "工作区",
      en: "Workspace",
      icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.2" width="5" height="5" rx="1"/><rect x="8.8" y="2.2" width="5" height="5" rx="1"/><rect x="2.2" y="8.8" width="5" height="5" rx="1"/><rect x="8.8" y="8.8" width="5" height="5" rx="1"/></svg>',
    },
    {
      id: "architecture",
      zh: "架构",
      en: "Architecture",
      icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.8" y="1.8" width="4.4" height="3" rx="0.8"/><rect x="1.8" y="11.2" width="4.4" height="3" rx="0.8"/><rect x="9.8" y="11.2" width="4.4" height="3" rx="0.8"/><path d="M8 4.8v3.2M4 11.2V8h8v3.2"/></svg>',
    },
    {
      id: "memory",
      zh: "记忆",
      en: "Memory",
      icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="4" rx="5.2" ry="2"/><path d="M2.8 4v4c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V4"/><path d="M2.8 8v4c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V8"/></svg>',
    },
    {
      id: "settings",
      zh: "设置",
      en: "Settings",
      icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/></svg>',
    },
  ];

  const I18N = {
    zh: {
      popOutActive: "在独立窗口中打开当前模块（也可右键或按住 Option 点击模块图标）",
      dockActive: "将当前独立窗口收回至主工作台",
      popOutHint: "右键可在独立窗口打开",
      themeLight: "外观：浅色（点击切换深色，右键跟随系统）",
      themeDark: "外观：深色（点击切换浅色，右键跟随系统）",
      themeSystem: "外观：跟随系统（点击切换深浅色）",
      langTip: "切换界面语言（简体中文 / English）",
      poppedTitle: (name) => `${name} 已在独立窗口中打开`,
      poppedDesc: "独立窗口与统一主工作台实时共享聊天、项目、架构、记忆与设置状态。你可以在旁侧切换其他模块并排工作，或随时将其收回主窗口。",
      focusWindow: "聚焦独立窗口",
      dockBack: "收回至主窗口",
    },
    en: {
      popOutActive: "Open current module in a separate window (or right-click / Option-click any module)",
      dockActive: "Dock standalone window back into the main workbench",
      popOutHint: "Right-click to open in separate window",
      themeLight: "Theme: Light (click for Dark, right-click for System)",
      themeDark: "Theme: Dark (click for Light, right-click for System)",
      themeSystem: "Theme: System (click to toggle Light/Dark)",
      langTip: "Switch language (简体中文 / English)",
      poppedTitle: (name) => `${name} is open in a separate window`,
      poppedDesc: "The standalone window shares live sessions, projects, architecture, memory, and settings with the main workbench. Switch to another module here to work side-by-side, or dock it back anytime.",
      focusWindow: "Focus Window",
      dockBack: "Dock Back Here",
    },
  };

  let state = {
    activeModule: "architecture",
    poppedOutModules: [],
    effectiveTheme: "dark",
    themePreference: "system",
    lang: "zh",
    isFullscreen: false,
    platform: host?.platform || "darwin",
  };

  const shellEl = document.getElementById("workbench-shell");
  const railModulesEl = document.getElementById("rail-modules");
  const btnPopout = document.getElementById("btn-popout");
  const iconPopout = document.getElementById("icon-popout");
  const btnTheme = document.getElementById("btn-theme");
  const iconTheme = document.getElementById("icon-theme");
  const btnLang = document.getElementById("btn-lang");
  const popoutCard = document.getElementById("popout-card");
  const popoutIcon = document.getElementById("popout-icon");
  const popoutTitle = document.getElementById("popout-title");
  const popoutDesc = document.getElementById("popout-desc");
  const btnFocusPopout = document.getElementById("btn-focus-popout");
  const btnDockPopout = document.getElementById("btn-dock-popout");

  function isZh() {
    return String(state.lang || "").toLowerCase().startsWith("zh");
  }

  function dict() {
    return isZh() ? I18N.zh : I18N.en;
  }

  function moduleLabel(mod) {
    return isZh() ? mod.zh : mod.en;
  }

  function isPopped(moduleId) {
    return Array.isArray(state.poppedOutModules) && state.poppedOutModules.includes(moduleId);
  }

  function renderThemeIcon() {
    if (state.effectiveTheme === "dark") {
      iconTheme.innerHTML = '<path d="M12.8 9.8A5.4 5.4 0 0 1 6.2 3.2a5.5 5.5 0 1 0 6.6 6.6Z"/>';
    } else {
      iconTheme.innerHTML = '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/>';
    }
  }

  function renderPopoutIcon(activeIsPopped) {
    if (activeIsPopped) {
      iconPopout.innerHTML = '<path d="M10.5 13.5h-7v-7M5.5 10.5l8-8M9 13.5h3A1.5 1.5 0 0 0 13.5 12V9"/>';
    } else {
      iconPopout.innerHTML = '<path d="M9.5 2.5h4v4M13.2 2.8 7.5 8.5M7 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9"/>';
    }
  }

  function render() {
    const t = dict();
    const zh = isZh();

    document.documentElement.lang = zh ? "zh-CN" : "en";
    document.documentElement.dataset.theme = state.effectiveTheme === "light" ? "light" : "dark";
    shellEl.dataset.platform = state.platform || "darwin";
    shellEl.dataset.fullscreen = state.isFullscreen ? "true" : "false";

    railModulesEl.innerHTML = MODULES.map((mod) => {
      const active = state.activeModule === mod.id;
      const popped = isPopped(mod.id);
      const label = moduleLabel(mod);
      return `<button type="button" class="rail-item${active ? " is-active" : ""}" role="tab" aria-selected="${active ? "true" : "false"}" data-module="${mod.id}" title="${label} · ${t.popOutHint}">
        <span class="rail-item-icon">${mod.icon}</span>
        <span class="rail-item-label">${label}</span>
        ${popped ? '<span class="rail-popout-badge" aria-hidden="true"></span>' : ""}
      </button>`;
    }).join("");

    const activeMod = MODULES.find((m) => m.id === state.activeModule) || MODULES[0];
    const activePopped = isPopped(activeMod.id);

    renderPopoutIcon(activePopped);
    btnPopout.classList.toggle("is-highlighted", activePopped);
    btnPopout.title = activePopped ? t.dockActive : t.popOutActive;

    renderThemeIcon();
    btnTheme.title = state.themePreference === "system"
      ? t.themeSystem
      : (state.effectiveTheme === "dark" ? t.themeDark : t.themeLight);

    btnLang.textContent = zh ? "中" : "EN";
    btnLang.title = t.langTip;

    if (activePopped) {
      popoutCard.hidden = false;
      popoutIcon.innerHTML = activeMod.icon;
      popoutTitle.textContent = t.poppedTitle(moduleLabel(activeMod));
      popoutDesc.textContent = t.poppedDesc;
      btnFocusPopout.textContent = t.focusWindow;
      btnDockPopout.textContent = t.dockBack;
    } else {
      popoutCard.hidden = true;
    }
  }

  railModulesEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-module]");
    if (!btn || !host) return;
    const modId = btn.dataset.module;
    if (event.altKey || event.shiftKey) {
      if (isPopped(modId)) {
        void host.focusPopOut(modId);
      } else {
        void host.popOutModule(modId);
      }
      return;
    }
    void host.selectModule(modId);
  });

  railModulesEl.addEventListener("contextmenu", (event) => {
    const btn = event.target.closest("[data-module]");
    if (!btn || !host) return;
    event.preventDefault();
    const modId = btn.dataset.module;
    if (isPopped(modId)) {
      void host.dockModule(modId);
    } else {
      void host.popOutModule(modId);
    }
  });

  btnPopout.addEventListener("click", () => {
    if (!host) return;
    if (isPopped(state.activeModule)) {
      void host.dockModule(state.activeModule);
    } else {
      void host.popOutModule(state.activeModule);
    }
  });

  btnTheme.addEventListener("click", () => {
    if (!host) return;
    const next = state.effectiveTheme === "dark" ? "light" : "dark";
    void host.setTheme(next);
  });

  btnTheme.addEventListener("contextmenu", (event) => {
    if (!host) return;
    event.preventDefault();
    void host.setTheme("system");
  });

  btnLang.addEventListener("click", () => {
    if (!host) return;
    const next = isZh() ? "en" : "zh";
    void host.setLang(next);
  });

  btnFocusPopout.addEventListener("click", () => {
    if (!host) return;
    void host.focusPopOut(state.activeModule);
  });

  btnDockPopout.addEventListener("click", () => {
    if (!host) return;
    void host.dockModule(state.activeModule);
  });

  function applyIncomingState(next) {
    if (!next || typeof next !== "object") return;
    state = { ...state, ...next };
    render();
  }

  if (host) {
    host.onState(applyIncomingState);
    host.getState().then(applyIncomingState).catch(() => render());
  } else {
    render();
  }
})();
