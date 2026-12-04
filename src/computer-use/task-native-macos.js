"use strict";

const NEW = ["New", "New Document", "新建", "新建文稿", "新建文档", "新增", "新增文件"];
const OPEN = ["Open", "打开", "開啟"];
const FILE = ["File", "文件", "檔案"];
const failure = (error, status = "not_executed") => ({ status, error });

function createNewDocument({ bridge, walk, using, equal, children, count, itemAt, messagingTimeout, windowNumber, check, pause }) {
  const { getAttr, getText, getBool, release, performAction, cfStr, findRunningApp, createApp } = bridge;
  const role = (el) => getText(el, "AXRole");
  function nested(el, limit, fn) {
    return using(children(el, limit), (list) => fn(Array.from({ length: Number(count(list)) }, (_, i) => itemAt(list, i))));
  }

  function pressMenu(app, currentProcess) {
    return using(getAttr(app, "AXMenuBar"), (bar) => nested(bar, 24, (menus) => {
      const file = menus.filter((el) => role(el) === "AXMenuBarItem" && FILE.includes(getText(el, "AXTitle")));
      if (file.length !== 1) return null;
      return nested(file[0], 4, (items) => {
        if (items.length !== 1 || role(items[0]) !== "AXMenu") return null;
        return nested(items[0], 32, (commands) => {
          const allowed = commands.filter((el) => role(el) === "AXMenuItem" && NEW.includes(getText(el, "AXTitle"))
            && getText(el, "AXMenuItemCmdChar").toLowerCase() === "n" && getBool(el, "AXEnabled") !== false);
          if (allowed.length !== 1 || !currentProcess()) return null;
          check();
          return performAction(allowed[0], cfStr("AXPress"));
        });
      });
    }));
  }

  function pressOpenPanel(panel, stillFocused) {
    const matches = [];
    function find(el, depth) {
      if (depth > 4 || matches.length > 1) return;
      const kind = role(el);
      if (kind === "AXButton") {
        if (NEW.includes(getText(el, "AXTitle")) && getBool(el, "AXEnabled") !== false) matches.push(bridge.retain(el));
      } else if (!["AXTable", "AXOutline", "AXList", "AXBrowser", "AXWebArea"].includes(kind)) {
        nested(el, 24, (items) => items.forEach((child) => find(child, depth + 1)));
      }
    }
    try {
      find(panel, 0);
      if (matches.length !== 1 || !stillFocused()) return null;
      check();
      return performAction(matches[0], cfStr("AXPress"));
    } finally { matches.forEach(release); }
  }

  return ({ bundleId, pid, windowId }) => {
    const running = findRunningApp(bundleId);
    if (!running || (pid && running.pid !== pid)) return failure("The application process changed or is unavailable.");
    const currentProcess = () => findRunningApp(bundleId)?.pid === running.pid;
    return using(createApp(running.pid), (app) => {
      messagingTimeout(app, 0.2);
      const old = walk.topLevel(app);
      try {
        if (windowId && !old.some((el) => windowNumber(el) === windowId)) return failure("The authorized window changed.");
        const delivered = using(getAttr(app, "AXFocusedWindow"), (focus) => {
          const openPanel = OPEN.includes(getText(focus, "AXTitle"))
            && ["AXWindow", "AXDialog", "AXSheet"].includes(role(focus));
          if (openPanel) return pressOpenPanel(focus, () => currentProcess()
            && using(getAttr(app, "AXFocusedWindow"), (el) => equal(el, focus)));
          if (getBool(focus, "AXModal") === true) return null;
          if (windowId && windowNumber(focus) !== windowId) return null;
          return pressMenu(app, currentProcess);
        });
        // using() returns null for absent AXFocusedWindow. This is normal for
        // a running document app with no window, so offer its exact New menu.
        const action = delivered ?? (!windowId && !using(getAttr(app, "AXFocusedWindow"), () => true)
          ? pressMenu(app, currentProcess) : null);
        if (action === null || action === -25206) return failure("No exact, enabled New command was available in the authorized app.");
        if (action !== 0) return failure("The New action was attempted and delivery could not be verified.", "unverified");
        for (let attempt = 0; attempt < 34; attempt++) {
          check();
          if (!currentProcess()) break;
          const roots = walk.topLevel(app);
          try {
            const added = roots.filter((el) => role(el) === "AXWindow" && getText(el, "AXSubrole") === "AXStandardWindow"
              && !old.some((previous) => equal(el, previous)));
            const id = added.length === 1 ? windowNumber(added[0]) : null;
            if (id) return { status: "ok", verification: "new-document-window", pid: running.pid, windowId: id };
          } finally { roots.forEach(release); }
          pause(65);
        }
        return failure("The New command was issued and no unique new window was verified.", "unverified");
      } finally { old.forEach(release); }
    }) || failure("The application is no longer available.");
  };
}

module.exports = { createNewDocument };
