"use strict";

const { createAxWalk } = require("./ax-walk-macos");

const QQ = "com.tencent.qq";
const TEXTEDIT = "com.apple.TextEdit";
const EDITABLE = new Set(["AXTextArea", "AXTextField", "AXTextEntryArea"]);
const unavailable = (code, error) => ({ status: "error", code, error });
const ok = (verification, extra = {}) => ({ status: "ok", verification, ...extra });

function createTaskNative({
  bridge, appServices, foundation, objc, using, equal, getType, readCFString,
  createString, children, count, itemAt, setTimeout,
  cgKey, cgFlags, cgUnicode, assertRunning, pause, sinceEvent, koffi,
}) {
  const { getAttr, getText, getBool, retain, release, cfStr, cfTrue, setAttr,
    createApp, findRunningApp, getFrontmostApp, restoreFrontmostApp, activateRunningApp } = bridge;
  const isSettable = appServices.func("int AXUIElementIsAttributeSettable(void *, void *, _Out_ bool *)");
  // Same optional identity lookup as Cua's macOS window scope. AX trust is
  // checked by the worker before entering this module.
  let getWindowNumber = null;
  try { getWindowNumber = appServices.func("int _AXUIElementGetWindow(void *, _Out_ uint32_t *)"); } catch {}

  const postToPid = appServices.func("void CGEventPostToPid(int, void *)");
  const globalPost = appServices.func("void CGEventPost(uint32_t, void *)");
  const rangeType = koffi.struct("CharacterTaskCFRange", { location: "long", length: "long" });
  const createRange = appServices.func("AXValueCreate", "void *", ["int", koffi.pointer(rangeType)]);
  const arrayType = foundation.func("unsigned long CFArrayGetTypeID()")();
  const getClass = objc.func("void *objc_getClass(const char *)");
  const selector = objc.func("void *sel_registerName(const char *)");
  const msg = objc.func("void *objc_msgSend(void *, void *)");
  const msgBool = objc.func("void *objc_msgSend(void *, void *, bool)");
  const msgDouble = objc.func("double objc_msgSend(void *, void *)");
  const cfFalse = () => msgBool(getClass("NSNumber"), selector("numberWithBool:"), false);
  const copyValue = (el, attr) => using(getAttr(el, attr), (ref) => readCFString(ref, 4096));
  const same = (a, b) => Boolean(a && b && equal(a, b));
  const roleOf = (el) => getText(el, "AXRole");
  const safeEditor = (el) => EDITABLE.has(roleOf(el)) && !/secure|password/i.test(getText(el, "AXSubrole"));
  function matchesWindow(el, win) {
    if (same(el, win) || using(getAttr(el, "AXWindow"), (owner) => same(owner, win))) return true;
    let parent = getAttr(el, "AXParent");
    for (let depth = 0; parent && depth < 28; depth++) {
      if (same(parent, win)) { release(parent); return true; }
      const next = getAttr(parent, "AXParent");
      release(parent);
      parent = next;
    }
    if (parent) release(parent);
    return false;
  }

  function childRefs(el, max) {
    return using(children(el, max), (array) =>
      Array.from({ length: Number(count(array)) }, (_, i) => retain(itemAt(array, i)))) || [];
  }

  const walk = createAxWalk({
    children: childRefs, getAttr, getText, getBool, equal, release, retain, pause, check: assertRunning,
    setTrue: (el, attr) => setAttr(el, cfStr(attr), cfTrue),
    arrayItems: (array, cap) => getType(array) === arrayType
      ? Array.from({ length: Math.min(cap, Number(count(array))) }, (_, i) => itemAt(array, i)) : [],
  });

  let bound;
  function checkIdentity(bundleId, taskId, requestedPid) {
    const running = findRunningApp(bundleId);
    if (!running || (requestedPid && running.pid !== requestedPid)) return null;
    const date = msg(running.inst, selector("launchDate"));
    if (!date) return null;
    const stamp = `${running.pid}:${msgDouble(date, selector("timeIntervalSince1970"))}`;
    if (bound && (bound.taskId !== taskId || bound.bundleId !== bundleId || bound.stamp !== stamp)) return null;
    bound ??= { taskId, bundleId, stamp, pid: running.pid };
    return running;
  }

  function settable(el, attr) {
    const result = [false];
    return isSettable(el, cfStr(attr), result) === 0 && result[0];
  }

  function waitFor(read, attempts = 13) {
    for (let i = 0; i < attempts; i++) {
      assertRunning();
      const result = read();
      if (result) return result;
      pause(45);
    }
    return null;
  }

  function postPair(pid, keycode, configure, guard, send = postToPid) {
    const down = cgKey(null, keycode, true);
    const up = cgKey(null, keycode, false);
    try {
      if (!down || !up) return false;
      configure(down);
      configure(up);
      assertRunning();
      if (!guard()) return false;
      send(pid, down);
      send(pid, up);
      return true;
    } finally {
      if (down) release(down);
      if (up) release(up);
    }
  }

  function editorValue(el, qq) {
    const raw = copyValue(el, "AXValue");
    // QQ's Chromium contenteditable exposes a trailing editor line terminator
    // even when the composer is empty. Preserve all other whitespace.
    return qq && raw !== null ? raw.replace(/(?:\r?\n|\u200b|\ufeff)$/u, "") : raw;
  }

  function writeAndRead(el, text, expectedBefore, focusGuard, pid, qq = false) {
    if (editorValue(el, qq) !== expectedBefore) return unavailable("draft_changed", "The verified editor's contents changed.");
    for (const attr of (qq ? ["AXValue", "AXSelectedText"] : ["AXValue"])) {
      if (!settable(el, attr)) continue;
      assertRunning();
      if (!focusGuard()) return unavailable("focus_changed", "The verified editor is no longer the task target.");
      const value = createString(null, Buffer.from(text, "utf16le"), text.length);
      const result = using(value, (ref) => setAttr(el, cfStr(attr), ref));
      if (result === -25205) continue; // Explicitly unsupported; no action was sent.
      if (result !== 0) return unavailable("action_uncertain", "Accessibility did not confirm the write. No input was retried.");
      return waitFor(() => focusGuard() && editorValue(el, qq) === text)
        ? ok("exact-ax-text", { value: text })
        : unavailable("action_uncertain", "Accessibility accepted the write, but the editor could not confirm it.");
    }
    if (!qq || /[\u0000-\u001f\u007f]/.test(text)) {
      return unavailable("editor_not_writable", "This exact editor has no supported write route.");
    }
    const characters = Array.from(text);
    for (let i = 0; i < characters.length; i += 8) {
      const part = characters.slice(i, i + 8).join("");
      if (!postPair(pid, 0, (event) => cgUnicode(event, part.length, Buffer.from(part, "utf16le")), focusGuard)) {
        return unavailable("input_uncertain", "Draft typing stopped. No input was retried.");
      }
    }
    return waitFor(() => focusGuard() && editorValue(el, qq) === text)
      ? ok("exact-text-after-window-input", { value: text })
      : unavailable("input_unverified", "App-scoped typing was sent, but the exact draft was not observed.");
  }

  function qqDraft({ action, taskId, bundleId, text }) {
    if (bundleId !== QQ || !["open", "qq_draft", "qq_read"].includes(action)) return unavailable("scope_denied", "Only the current QQ draft is in scope.");
    const running = checkIdentity(QQ, taskId);
    if (!running) return unavailable("qq_not_ready", "Open the approved test conversation in QQ and focus its empty editor.");
    return using(createApp(running.pid), (app) => {
      setTimeout(app, 0.25);
      const win = getAttr(app, "AXFocusedWindow") || getAttr(app, "AXMainWindow");
      return using(win, (window) => {
        if (bound.window && !same(bound.window, window)) return unavailable("window_changed", "The approved QQ window changed.");
        let editor = getAttr(app, "AXFocusedUIElement");
        if (!editor || roleOf(editor) !== "AXTextArea" || !safeEditor(editor)) {
          if (editor) release(editor);
          const findEditor = () => findTextEditor(window, { maxNodes: 780, maxDepth: 36, maxChildren: 80 });
          editor = findEditor();
          if (!editor) {
            walk.ensureWebContent(app, window, { chromium: true, stamp: bound.stamp });
            editor = findEditor();
          }
        }
        return using(editor, (el) => {
          if (roleOf(el) !== "AXTextArea" || !safeEditor(el) || !matchesWindow(el, window)) {
            return unavailable("qq_editor_missing", "Focus the empty editor in the approved QQ test conversation.");
          }
          if (bound.editor && !same(bound.editor, el)) return unavailable("editor_changed", "The approved QQ editor changed.");
          const lastUserClick = () => performance.now() - Math.min(sinceEvent(1, 1), sinceEvent(1, 3)) * 1000;
          const guard = () => (!bound.editor || lastUserClick() <= bound.userClick + 12)
            && using(getAttr(app, "AXFocusedWindow") || getAttr(app, "AXMainWindow"), (current) =>
            same(current, window) && matchesWindow(el, window) && safeEditor(el)
            && using(getAttr(app, "AXFocusedUIElement"), (focused) => same(focused, el)));
          if (!guard() && settable(el, "AXFocused")) {
            assertRunning();
            setAttr(el, cfStr("AXFocused"), cfTrue);
          }
          if (action === "open") {
            if (editorValue(el, true) !== "") return unavailable("draft_not_empty", "The QQ editor is unavailable or contains a draft. It was left untouched.");
            bound.window ??= retain(window);
            bound.editor ??= retain(el);
            bound.userClick = lastUserClick();
            return ok("focused-empty-qq-editor");
          }
          if (!bound.editor || !guard()) return unavailable("qq_not_ready", "The authorized QQ editor is no longer focused.");
          if (action === "qq_read") return editorValue(el, true) === text
            ? ok("exact-qq-draft", { value: text }) : unavailable("draft_unverified", "The exact QQ draft was not observed.");
          if (typeof text !== "string" || !text || text.length > 500 || /[\u0000-\u001f\u007f]/.test(text)) {
            return unavailable("invalid_draft", "QQ draft tasks accept only a single line of plain text.");
          }
          return writeAndRead(el, text, "", guard, running.pid, true);
        }) || unavailable("qq_editor_missing", "QQ has not exposed the focused editor.");
      }) || unavailable("qq_window_missing", "QQ has no verified window in the current session.");
    }) || unavailable("qq_not_ready", "Could not attach to QQ.");
  }

  function findTextEditor(root, { maxNodes = 95, maxDepth = 13, maxChildren = 35 } = {}) {
    const found = [];
    const deadline = Date.now() + 1900;
    let remaining = maxNodes;
    function visit(el, depth) {
      if (remaining-- <= 0 || depth > maxDepth || Date.now() >= deadline || found.length > 1) return;
      assertRunning();
      if (roleOf(el) === "AXTextArea" && safeEditor(el)) { found.push(retain(el)); return; }
      if (["AXToolbar", "AXSheet", "AXMenu", "AXStaticText"].includes(roleOf(el))) return;
      const refs = childRefs(el, maxChildren);
      try { for (const child of refs) visit(child, depth + 1); } finally { for (const child of refs) release(child); }
    }
    visit(root, 0);
    if (found.length === 1) return found[0];
    for (const el of found) release(el);
    return null;
  }

  function pressTextEditNew(app, running) {
    return using(getAttr(app, "AXMenuBar"), (bar) => {
      const menuItems = childRefs(bar, 24);
      try {
        const file = menuItems.filter((el) => roleOf(el) === "AXMenuBarItem"
          && ["File", "文件", "檔案"].includes(getText(el, "AXTitle")));
        if (file.length !== 1) return null;
        const menus = childRefs(file[0], 4);
        try {
          if (menus.length !== 1 || roleOf(menus[0]) !== "AXMenu") return null;
          const items = childRefs(menus[0], 25);
          try {
            const target = items.filter((el) => roleOf(el) === "AXMenuItem"
              && ["New", "New Document", "新建", "新建文稿", "新增", "新增文件"].includes(getText(el, "AXTitle"))
              && getText(el, "AXMenuItemCmdChar").toLowerCase() === "n" && getBool(el, "AXEnabled") !== false);
            if (target.length !== 1 || findRunningApp(TEXTEDIT)?.pid !== running.pid) return null;
            assertRunning();
            const result = bridge.performAction(target[0], cfStr("AXPress"));
            return result === 0 ? ok("textedit-native-new-menu")
              : result === -25206 ? null
                : unavailable("action_uncertain", "The exact TextEdit New menu action did not confirm delivery.");
          } finally { for (const child of items) release(child); }
        } finally { for (const child of menus) release(child); }
      } finally { for (const child of menuItems) release(child); }
    });
  }

  function isOpenPanel(el) {
    return Boolean(el && ["Open", "打开", "開啟"].includes(getText(el, "AXTitle")));
  }

  function handleOpenPanel(focus, app, running, stillFocused) {
    const candidates = { newDocument: [], cancel: [] };
    function collect(el, depth = 0) {
      if (depth > 3) return;
      const refs = childRefs(el, 18);
      try {
        for (const child of refs) {
          const role = roleOf(child);
          if (role === "AXButton") {
            const title = getText(child, "AXTitle");
            if (["New Document", "新建文稿", "新建文档", "新增文件"].includes(title)) candidates.newDocument.push(retain(child));
            if (["Cancel", "取消"].includes(title)) candidates.cancel.push(retain(child));
          } else if (!["AXTable", "AXOutline", "AXList", "AXBrowser"].includes(role)) {
            collect(child, depth + 1);
          }
        }
      } finally { for (const child of refs) release(child); }
    }
    collect(focus);
    try {
      const fresh = candidates.newDocument.length === 1 ? candidates.newDocument[0] : null;
      const cancel = !candidates.newDocument.length && isOpenPanel(focus) && candidates.cancel.length === 1
        ? candidates.cancel[0] : null;
      if ((!fresh && !cancel) || !stillFocused()) return unavailable("modal_blocked", "The TextEdit panel has no uniquely verified action.");
      assertRunning();
      if (bridge.performAction(fresh || cancel, cfStr("AXPress")) !== 0) return unavailable("action_uncertain", "TextEdit did not confirm the exact panel action.");
      if (fresh) return ok("open-panel-new-document");
      if (!waitFor(() => !using(getAttr(app, "AXFocusedWindow"), (el) => same(el, focus)))) {
        return unavailable("modal_blocked", "The open-file panel did not close.");
      }
      return pressTextEditNew(app, running) || unavailable("new_document_unverified", "The New command was unavailable after closing the panel.");
    } finally {
      for (const el of [...candidates.newDocument, ...candidates.cancel]) release(el);
    }
  }

  function bindNewDocument(app, oldRoots, delivered) {
    if (!delivered || delivered.status !== "ok") return delivered;
    const fresh = waitFor(() => {
      const roots = walk.topLevel(app);
      try {
        const matches = roots.filter((el) => roleOf(el) === "AXWindow"
          && getText(el, "AXSubrole") === "AXStandardWindow"
          && !oldRoots.some((old) => same(el, old))
          && using(findTextEditor(el), (editor) => editorValue(editor, false) === ""));
        return matches.length === 1 ? retain(matches[0]) : null;
      } finally { for (const root of roots) release(root); }
    }, 34);
    if (!fresh) return unavailable("new_document_unverified", "No unique, newly created blank TextEdit document was observed.");
    bound.window = fresh;
    const out = [0];
    if (getWindowNumber?.(fresh, out) === 0) bound.windowId = out[0];
    return ok("new-document-window", { foreground: delivered.foreground === true, windowId: bound.windowId });
  }

  function textedit({ action, taskId, pid, originPid, text, previous }) {
    const running = checkIdentity(TEXTEDIT, taskId, pid);
    if (!running) return unavailable("process_changed", "The permitted TextEdit process changed.");
    return using(createApp(pid), (app) => {
      setTimeout(app, 0.25);
      const top = walk.topLevel(app);
      try {
        if (action === "new_document") {
          if (bound.window) return unavailable("scope_denied", "This task already owns a TextEdit document.");
          const openPanel = using(getAttr(app, "AXFocusedWindow"), isOpenPanel);
          const fromMenu = !openPanel && pressTextEditNew(app, running);
          if (fromMenu) return bindNewDocument(app, top, fromMenu);
          const at = getFrontmostApp()?.pid;
          if (!at || (at !== pid && at !== originPid && at !== process.pid)) {
            return unavailable("focus_changed", "The user changed the foreground app.");
          }
          if (at !== pid) activateRunningApp(running, TEXTEDIT, app);
          const front = () => getFrontmostApp()?.pid === pid;
          if (!waitFor(front)) return unavailable("shortcut_not_sent", "TextEdit did not become the verified foreground app.");
          const focus = getAttr(app, "AXFocusedWindow");
          const frontDocument = () => front() && (focus
            ? using(getAttr(app, "AXFocusedWindow"), (current) => same(current, focus))
            : !using(getAttr(app, "AXFocusedWindow"), () => true));
          try {
            const dialog = focus && (isOpenPanel(focus) || getText(focus, "AXSubrole") === "AXDialog");
            if (dialog) {
              const delivered = handleOpenPanel(focus, app, running, frontDocument);
              return bindNewDocument(app, top, { ...delivered, foreground: at !== pid });
            }
            if (!postPair(pid, 45, (event) => cgFlags(event, 1 << 20), frontDocument, (_pid, event) => globalPost(0, event))) {
              return unavailable("shortcut_not_sent", "The TextEdit window could not be verified for Command+N.");
            }
            return bindNewDocument(app, top, ok("app-level-command-n", { foreground: at !== pid }));
          } finally {
            if (focus) release(focus);
            if (at !== pid && front()) restoreFrontmostApp({ pid: at }, pid);
          }
        }
        const win = bound.window && top.find((el) => same(el, bound.window));
        if (!win) return unavailable("window_changed", "The task-created TextEdit window is unavailable.");
        return using(retain(win), (win) => {
          if (action === "minimize" || action === "restore") {
            const minimized = action === "minimize";
            if (!settable(win, "AXMinimized")) return unavailable("window_not_settable", "TextEdit did not expose a safe minimize / restore action.");
            assertRunning();
            const result = setAttr(win, cfStr("AXMinimized"), minimized ? cfTrue : cfFalse());
            return result === 0 && waitFor(() => getBool(win, "AXMinimized") === minimized)
              ? ok(minimized ? "window-minimized" : "window-restored")
              : unavailable("window_unverified", "The requested window state could not be verified.");
          }
          return using(findTextEditor(win), (el) => {
            const current = copyValue(el, "AXValue");
            if (action === "read_text") return current === text
              ? ok("exact-ax-text", { value: text })
              : unavailable("text_unverified", "The TextEdit document did not contain the expected text.");
            if (action === "select_all") {
              if (current !== text || !text) return unavailable("text_changed", "The task document's contents changed.");
              if (!settable(el, "AXSelectedTextRange")) return unavailable("selection_not_settable", "TextEdit did not expose its selection range.");
              const range = createRange(4, { location: 0, length: text.length }); // kAXValueCFRangeType
              assertRunning();
              const selected = using(range, (value) => setAttr(el, cfStr("AXSelectedTextRange"), value));
              return selected === 0 && waitFor(() => copyValue(el, "AXSelectedText") === text)
                ? ok("all-text-selected")
                : unavailable("selection_unverified", "Text selection could not be verified.");
            }
            if (action !== "write_text" || typeof text !== "string" || text.length > 2000) return unavailable("scope_denied", "This exact TextEdit action is unavailable.");
            return writeAndRead(el, text, previous, () => matchesWindow(el, win), pid);
          }) || unavailable("editor_missing", "The task document does not expose one verified editor.");
        });
      } finally {
        for (const el of top) release(el);
      }
    }) || unavailable("process_changed", "TextEdit is no longer available.");
  }

  function dispose() {
    if (bound?.editor) release(bound.editor);
    if (bound?.window) release(bound.window);
  }

  return { qqDraft, textedit, dispose };
}

module.exports = { createTaskNative };
