"use strict";

(function initCharacterShell() {
  const host = window.characterShell;

  const MODULES = [
    ["architecture", "arch", "架构画布", "Architecture Studio"],
    ["chat", "chat", "聊天", "Chat"],
    ["workspace", "workspace", "工作区", "Workspace"],
    ["memory", "memory", "记忆", "Memory"],
    ["settings", "settings", "设置", "Settings"],
  ].map(([id, glyph, zh, en]) => ({id, icon: I(glyph,18), zh, en}));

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
      closedTitle: name => name + " 的独立窗口已关闭",
      closedDesc: "工作状态已保留。可重新打开独立窗口，或将模块收回主窗口。",
      reopen: "重新打开独立窗口",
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
      closedTitle: name => name + " window closed",
      closedDesc: "Your work is preserved. Reopen the separate window or dock the module here.",
      reopen: "Reopen Window",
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

  const railModulesEl = document.getElementById("rail-modules");
  const btnPopout = document.getElementById("btn-popout");
  const btnTheme = document.getElementById("btn-theme");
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

  function render() {
    const t = dict(), zh = isZh();
    const activeMod = MODULES.find(m => m.id === state.activeModule) || MODULES[0];
    const activePopped = isPopped(activeMod.id);
    document.documentElement.lang = zh ? "zh-CN" : "en";
    document.documentElement.dataset.theme = state.effectiveTheme;
    railModulesEl.innerHTML = MODULES.map(mod => {
      const label = moduleLabel(mod);
      const current = mod.id === activeMod.id;
      return (mod.id === "settings" ? '<span class="sp"></span>' : "") +
        '<button class="rb' + (current ? ' is-active' : '') + '" data-module="' + mod.id + '" aria-label="' + label + '" title="' + label + ' · ' + t.popOutHint + '"' +
        (current ? ' aria-current="page"' : "") + '>' + mod.icon + '</button>';
    }).join("");
    // The host retains provider identities for existing windows and deep links.
    // Only the return action is navigation on a secondary surface.
    for (const button of railModulesEl.querySelectorAll("[data-module]")) {
      button.hidden = button.dataset.module !== "architecture";
      if (!button.hidden) button.title = zh ? "返回组织" : "Back to organization";
    }
    btnPopout.innerHTML = I(activePopped ? "dock" : "ext",17);
    btnPopout.title = activePopped ? t.dockActive : t.popOutActive;

    btnTheme.innerHTML = I(state.effectiveTheme === "dark" ? "sun" : "moon",17);
    btnTheme.title = state.themePreference === "system"
      ? t.themeSystem
      : (state.effectiveTheme === "dark" ? t.themeDark : t.themeLight);

    btnLang.textContent = zh ? "EN" : "中";
    btnLang.title = t.langTip;

    if (activePopped) {
      popoutCard.hidden = false;
      popoutIcon.innerHTML = activeMod.icon;
      const closed = state.closedPopouts?.includes(activeMod.id);
      popoutTitle.textContent = (closed ? t.closedTitle : t.poppedTitle)(moduleLabel(activeMod));
      popoutDesc.textContent = closed ? t.closedDesc : t.poppedDesc;
      btnFocusPopout.textContent = closed ? t.reopen : t.focusWindow;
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
