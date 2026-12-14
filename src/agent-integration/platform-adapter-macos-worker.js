"use strict";

// Native macOS Accessibility worker executed inside Electron's own process tree
// (worker_thread) so it inherits the exact macOS Accessibility trust granted to
// Character OS / Electron without spawning osascript or System Events.
const { parentPort, workerData } = require("node:worker_threads");
const { execFileSync } = require("node:child_process");
const koffi = require("koffi");
const { comparable, cleanModelPickerLabel, matchesModel, normalizeEffort, splitModelLabel } = require("./model-selection");

let cancelFlag = workerData?.cancelBuffer ? new Int32Array(workerData.cancelBuffer) : null;
const isCancelled = () => Boolean(cancelFlag && Atomics.load(cancelFlag, 0) !== 0);

const K_UTF8 = 0x08000100;
const K_AX_VALUE_CGPOINT = 1;
const K_AX_VALUE_CGSIZE = 2;
const K_CG_HID_EVENT_TAP = 0;
const K_CG_EVENT_LEFT_MOUSE_DOWN = 1;
const K_CG_EVENT_LEFT_MOUSE_UP = 2;
const K_CG_MOUSE_BUTTON_LEFT = 0;
const K_CG_EVENT_FLAG_MASK_COMMAND = 0x00100000;
const KEYCODE_V = 9;
const KEYCODE_RETURN = 36;
const KEYCODE_ESCAPE = 53;
const KEYCODE_LEFT = 123;
const KEYCODE_RIGHT = 124;
const K_CG_EVENT_MOUSE_MOVED = 5;

const CGPoint = koffi.struct("CGPoint", { x: "double", y: "double" });
const CGSize = koffi.struct("CGSize", { width: "double", height: "double" });
const SLEEP_CELL = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  let remaining = Math.max(0, Number(ms) || 0);
  while (remaining > 0 && !isCancelled()) {
    const slice = Math.min(remaining, 40);
    Atomics.wait(SLEEP_CELL, 0, 0, slice);
    remaining -= slice;
  }
}

function createAxRuntime({ persistent = false } = {}) {
  const foundation = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
  const appServices = koffi.load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices");
  const appKit = koffi.load("/System/Library/Frameworks/AppKit.framework/AppKit");
  const objc = koffi.load("/usr/lib/libobjc.A.dylib");
  void appKit;

  const createString = foundation.func("void *CFStringCreateWithCString(void *, const char *, uint32_t)");
  const getString = foundation.func("bool CFStringGetCString(void *, void *, long, uint32_t)");
  const getType = foundation.func("unsigned long CFGetTypeID(void *)");
  const stringType = foundation.func("unsigned long CFStringGetTypeID()")();
  const urlType = foundation.func("unsigned long CFURLGetTypeID()")();
  const urlString = foundation.func("void *CFURLGetString(void *)");
  const arrayType = foundation.func("unsigned long CFArrayGetTypeID()")();
  const boolType = foundation.func("unsigned long CFBooleanGetTypeID()")();
  const boolVal = foundation.func("bool CFBooleanGetValue(void *)");
  const getCount = foundation.func("long CFArrayGetCount(void *)");
  const getItem = foundation.func("void *CFArrayGetValueAtIndex(void *, long)");
  const release = foundation.func("void CFRelease(void *)");
  const retain = foundation.func("void *CFRetain(void *)");

  const isTrusted = appServices.func("bool AXIsProcessTrusted()");
  const getElementPid = appServices.func("int AXUIElementGetPid(void *, _Out_ int *)");
  const createApp = appServices.func("void *AXUIElementCreateApplication(int)");
  const setMessagingTimeout = appServices.func("int AXUIElementSetMessagingTimeout(void *, float)");
  const copyAttr = appServices.func("int AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)");
  const setAttr = appServices.func("int AXUIElementSetAttributeValue(void *, void *, void *)");
  const performAction = appServices.func("int AXUIElementPerformAction(void *, void *)");
  const axValueGetPoint = appServices.func("bool AXValueGetValue(void *, int, _Out_ CGPoint *)");
  const axValueGetSize = appServices.func("bool AXValueGetValue(void *, int, _Out_ CGSize *)");

  const cgCreateMouse = appServices.func("void *CGEventCreateMouseEvent(void *, uint32_t, CGPoint, uint32_t)");
  const cgCreateKey = appServices.func("void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)");
  const cgSetFlags = appServices.func("void CGEventSetFlags(void *, uint64_t)");
  const cgPost = appServices.func("void CGEventPost(uint32_t, void *)");

  const getClass = objc.func("void *objc_getClass(const char *)");
  const selector = objc.func("void *sel_registerName(const char *)");
  const msg = objc.func("void *objc_msgSend(void *, void *)");
  const msgObject = objc.func("void *objc_msgSend(void *, void *, void *)");
  const msgIndex = objc.func("void *objc_msgSend(void *, void *, unsigned long)");
  const msgInt = objc.func("int objc_msgSend(void *, void *)");
  const msgIntArg = objc.func("void *objc_msgSend(void *, void *, int)");
  const msgBoolRet = objc.func("bool objc_msgSend(void *, void *)");
  const msgBoolArg = objc.func("void *objc_msgSend(void *, void *, bool)");
  const msgULongRet = objc.func("unsigned long objc_msgSend(void *, void *)");
  const msgActivate = objc.func("bool objc_msgSend(void *, void *, unsigned long)");

  function nsStringToUtf8(nsStr) {
    if (!nsStr) return "";
    const buf = Buffer.alloc(1024);
    if (!getString(nsStr, buf, buf.length, K_UTF8)) return "";
    const end = buf.indexOf(0);
    return buf.subarray(0, end === -1 ? buf.length : end).toString("utf8").trim();
  }

  const openPool = () => msg(msg(getClass("NSAutoreleasePool"), selector("alloc")), selector("init"));
  const drainPool = (pool) => { if (pool) msg(pool, selector("drain")); };
  const pool = openPool();
  const cfStrings = new Map();
  const cfTrue = msgBoolArg(getClass("NSNumber"), selector("numberWithBool:"), true);
  if (persistent) retain(cfTrue);

  function cfStr(text) {
    if (!cfStrings.has(text)) cfStrings.set(text, createString(null, text, K_UTF8));
    return cfStrings.get(text);
  }

  function getAttr(el, name) {
    const out = [null];
    return copyAttr(el, cfStr(name), out) === 0 ? out[0] : null;
  }

  function getText(el, name) {
    const val = getAttr(el, name);
    if (!val) return "";
    try {
      const str = name === "AXURL" && getType(val) === urlType ? urlString(val) : val;
      if (!str || getType(str) !== stringType) return "";
      const buf = Buffer.alloc(8192);
      if (!getString(str, buf, buf.length, K_UTF8)) return "";
      const end = buf.indexOf(0);
      return buf.subarray(0, end === -1 ? buf.length : end).toString("utf8").trim();
    } finally {
      release(val);
    }
  }

  function getBool(el, name) {
    const val = getAttr(el, name);
    if (!val) return null;
    try {
      return getType(val) === boolType ? boolVal(val) : null;
    } finally {
      release(val);
    }
  }

  function getFrame(el) {
    const posVal = getAttr(el, "AXPosition");
    const sizeVal = getAttr(el, "AXSize");
    if (!posVal || !sizeVal) {
      if (posVal) release(posVal);
      if (sizeVal) release(sizeVal);
      return null;
    }
    try {
      const pt = { x: 0, y: 0 };
      const sz = { width: 0, height: 0 };
      const okPt = axValueGetPoint(posVal, K_AX_VALUE_CGPOINT, pt);
      const okSz = axValueGetSize(sizeVal, K_AX_VALUE_CGSIZE, sz);
      if (!okPt || !okSz || sz.width <= 0 || sz.height <= 0) return null;
      return { x: pt.x, y: pt.y, width: sz.width, height: sz.height };
    } finally {
      release(posVal);
      release(sizeVal);
    }
  }

  function findRunningApp(bundleId) {
    const cfBid = createString(null, bundleId, K_UTF8);
    try {
      const list = msgObject(getClass("NSRunningApplication"), selector("runningApplicationsWithBundleIdentifier:"), cfBid);
      const count = list ? Number(msgULongRet(list, selector("count"))) : 0;
      if (!count) return null;
      const inst = msgIndex(list, selector("objectAtIndex:"), 0);
      return {
        inst,
        pid: msgInt(inst, selector("processIdentifier")),
        isHidden: msgBoolRet(inst, selector("isHidden")),
        isActive: msgBoolRet(inst, selector("isActive")),
      };
    } finally {
      release(cfBid);
    }
  }

  function activateRunningApp(running, bundleId, axApp) {
    // 1. LaunchServices `open -b` reliably switches macOS Spaces and activates
    //    background apps on macOS 14+ where NSRunningApplication.activateWithOptions
    //    is ignored for non-frontmost callers.
    if (bundleId) {
      try {
        execFileSync("/usr/bin/open", ["-b", bundleId], { timeout: 4000 });
      } catch {}
    }
    if (running && running.inst) {
      try {
        if (running.isHidden) msg(running.inst, selector("unhide"));
        msgActivate(running.inst, selector("activateWithOptions:"), 3);
      } catch {}
    }
    if (axApp) {
      try { setAttr(axApp, cfStr("AXFrontmost"), cfTrue); } catch {}
    }
  }

  function getFrontmostApp() {
    try {
      const workspace = msg(getClass("NSWorkspace"), selector("sharedWorkspace"));
      const frontmost = workspace && msg(workspace, selector("frontmostApplication"));
      if (!frontmost) return null;
      const pid = msgInt(frontmost, selector("processIdentifier"));
      if (!pid || pid <= 0) return null;
      const bidRef = msg(frontmost, selector("bundleIdentifier"));
      const bundleId = nsStringToUtf8(bidRef);
      return { pid, bundleId };
    } catch {
      return null;
    }
  }

  function restoreFrontmostApp(targetApp, expectedCurrentPid) {
    if (!targetApp || (!targetApp.pid && !targetApp.bundleId)) {
      return { restored: false, reason: "no_target" };
    }
    const current = getFrontmostApp();
    if (expectedCurrentPid && current?.pid !== expectedCurrentPid) {
      return { restored: false, reason: "foreground_changed_or_unknown", currentBundleId: current?.bundleId || "" };
    }
    if (current && targetApp.pid && current.pid === targetApp.pid) {
      return { restored: true, reason: "already_frontmost", bundleId: targetApp.bundleId || current.bundleId || "" };
    }
    let inst = null;
    try {
      if (targetApp.pid > 0) {
        inst = msgIntArg(getClass("NSRunningApplication"), selector("runningApplicationWithProcessIdentifier:"), targetApp.pid);
      }
      if (!inst && targetApp.bundleId) {
        inst = findRunningApp(targetApp.bundleId)?.inst || null;
      }
      if (!inst) return { restored: false, reason: "target_not_running" };
      const terminated = msgBoolRet(inst, selector("isTerminated"));
      if (terminated) return { restored: false, reason: "target_terminated" };
      msgActivate(inst, selector("activateWithOptions:"), 3);
      for (let i = 0; i < 6 && !isCancelled(); i++) {
        sleepSync(40);
        const nowFront = getFrontmostApp();
        if (nowFront && ((targetApp.pid && nowFront.pid === targetApp.pid) || (targetApp.bundleId && nowFront.bundleId === targetApp.bundleId))) {
          return { restored: true, bundleId: nowFront.bundleId || targetApp.bundleId || "" };
        }
        if (expectedCurrentPid && nowFront?.pid !== expectedCurrentPid) {
          return { restored: false, reason: "foreground_changed_or_unknown", currentBundleId: nowFront?.bundleId || "" };
        }
      }
      if (targetApp.bundleId && (!expectedCurrentPid || getFrontmostApp()?.pid === expectedCurrentPid)) {
        try { execFileSync("/usr/bin/open", ["-b", targetApp.bundleId], { timeout: 3000 }); } catch {}
        sleepSync(80);
        const afterOpen = getFrontmostApp();
        if (afterOpen && ((targetApp.pid && afterOpen.pid === targetApp.pid) || afterOpen.bundleId === targetApp.bundleId)) {
          return { restored: true, bundleId: afterOpen.bundleId || targetApp.bundleId };
        }
      }
      return { restored: false, reason: "activation_not_confirmed" };
    } catch {
      return { restored: false, reason: "restore_error" };
    }
  }

  function isAppFrontmost(axApp) {
    if (!axApp) return false;
    const pid = [0];
    if (getElementPid(axApp, pid) !== 0 || !pid[0]) return false;
    const workspace = msg(getClass("NSWorkspace"), selector("sharedWorkspace"));
    const frontmost = workspace && msg(workspace, selector("frontmostApplication"));
    return Boolean(frontmost && msgInt(frontmost, selector("processIdentifier")) === pid[0]);
  }

  function readElementTextDeep(el) {
    if (!el) return "";
    const parts = [];
    const direct = getText(el, "AXValue");
    if (direct) return normalizeLabel(direct);
    walkTree(el, (node) => {
      if (node === el) return null;
      const role = getText(node, "AXRole");
      if (role === "AXStaticText" || role === "AXTextArea" || role === "AXTextField") {
        const v = getText(node, "AXValue") || getText(node, "AXTitle");
        if (v) parts.push(v);
      }
      return null;
    }, { maxDepth: 8, maxNodes: 120, timeoutMs: 400 });
    return normalizeLabel(parts.join(" "));
  }

  // Collects candidate windows including AXMainWindow / AXFocusedWindow so apps
  // on another macOS Space are STILL inspectable when AXWindows returns empty!
  function getAppWindows(axApp) {
    const out = [];
    const seenTitles = new Set();
    const tryAdd = (w) => {
      if (!w) return;
      const subrole = getText(w, "AXSubrole");
      const title = getText(w, "AXTitle");
      const frame = getFrame(w);
      const key = `${subrole}|${title}|${frame ? `${Math.round(frame.x)},${Math.round(frame.y)}` : ""}`;
      if (seenTitles.has(key)) { release(w); return; }
      seenTitles.add(key);
      out.push({ el: w, title, subrole, frame });
    };
    const mainWin = getAttr(axApp, "AXMainWindow");
    if (mainWin) tryAdd(mainWin);
    const focusedWin = getAttr(axApp, "AXFocusedWindow");
    if (focusedWin) tryAdd(focusedWin);
    const winsRef = getAttr(axApp, "AXWindows");
    if (winsRef) {
      try {
        if (getType(winsRef) === arrayType) {
          const count = Math.min(Number(getCount(winsRef)), 12);
          for (let i = 0; i < count; i++) {
            const item = getItem(winsRef, i);
            if (item) tryAdd(retain(item));
          }
        }
      } finally {
        release(winsRef);
      }
    }
    // Prefer standard windows first
    out.sort((a, b) => (b.subrole === "AXStandardWindow" ? 1 : 0) - (a.subrole === "AXStandardWindow" ? 1 : 0));
    return out;
  }

  function walkTree(root, visitor, { maxDepth = 42, maxNodes = 4200, timeoutMs = 2600 } = {}) {
    let visited = 0;
    const deadline = Date.now() + timeoutMs;
    function dfs(el, depth) {
      if (!el || isCancelled() || depth > maxDepth || visited >= maxNodes || Date.now() >= deadline) return null;
      visited += 1;
      const stop = visitor(el, depth);
      if (stop) return stop;
      const children = getAttr(el, "AXChildren");
      if (!children) return null;
      try {
        if (getType(children) !== arrayType) return null;
        const count = Math.min(Number(getCount(children)), 180);
        for (let i = 0; i < count; i++) {
          if (isCancelled()) return null;
          const res = dfs(getItem(children, i), depth + 1);
          if (res) return res;
        }
      } finally {
        release(children);
      }
      return null;
    }
    const found = dfs(root, 0);
    return { found, visited };
  }

  function enableManualAccessibility(axApp) {
    setMessagingTimeout(axApp, 0.5);
    setAttr(axApp, cfStr("AXManualAccessibility"), cfTrue);
    setAttr(axApp, cfStr("AXEnhancedUserInterface"), cfTrue);
  }

  function clickAt(x, y) {
    const pt = { x, y };
    const down = cgCreateMouse(null, K_CG_EVENT_LEFT_MOUSE_DOWN, pt, K_CG_MOUSE_BUTTON_LEFT);
    const up = cgCreateMouse(null, K_CG_EVENT_LEFT_MOUSE_UP, pt, K_CG_MOUSE_BUTTON_LEFT);
    if (down) { cgPost(K_CG_HID_EVENT_TAP, down); release(down); }
    sleepSync(30);
    if (up) { cgPost(K_CG_HID_EVENT_TAP, up); release(up); }
  }

  function hoverAt(x, y) {
    const move = cgCreateMouse(null, K_CG_EVENT_MOUSE_MOVED, { x, y }, K_CG_MOUSE_BUTTON_LEFT);
    if (move) { cgPost(K_CG_HID_EVENT_TAP, move); release(move); }
  }

  function sendKey(keycode, flags = 0) {
    const down = cgCreateKey(null, keycode, true);
    const up = cgCreateKey(null, keycode, false);
    if (down) {
      if (flags) cgSetFlags(down, flags);
      cgPost(K_CG_HID_EVENT_TAP, down);
      release(down);
    }
    sleepSync(25);
    if (up) {
      if (flags) cgSetFlags(up, flags);
      cgPost(K_CG_HID_EVENT_TAP, up);
      release(up);
    }
  }

  function readClipboardText() {
    try { return execFileSync("/usr/bin/pbpaste", [], { timeout: 1500 }).toString("utf8"); } catch { return null; }
  }

  function writeClipboardText(text) {
    execFileSync("/usr/bin/pbcopy", [], { input: Buffer.from(String(text), "utf8"), timeout: 1500 });
  }

  function cleanup() {
    for (const s of cfStrings.values()) release(s);
    cfStrings.clear();
    if (persistent) release(cfTrue);
    else drainPool(pool);
  }

  return {
    isTrusted,
    createApp,
    release,
    retain,
    cfStr,
    cfTrue,
    getAttr,
    setAttr,
    performAction,
    getText,
    getBool,
    getFrame,
    findRunningApp,
    getFrontmostApp,
    restoreFrontmostApp,
    activateRunningApp,
    isAppFrontmost,
    readElementTextDeep,
    getAppWindows,
    walkTree,
    enableManualAccessibility,
    clickAt,
    sendKey,
    hoverAt,
    readClipboardText,
    writeClipboardText,
    cleanup,
    ...(persistent ? { foundation, appServices, objc, CGPoint, CGSize, openPool, drainPool, initialPool: pool } : {}),
  };
}

function normalizeLabel(str) {
  return String(str || "").replace(/\s+/g, " ").trim();
}

function isAntigravityComposer(role, desc, title, placeholder) {
  if (role !== "AXTextArea" && role !== "AXTextField") return false;
  if (/message input|ask|prompt|reply|chat|输入/i.test(`${desc} ${title} ${placeholder}`)) return true;
  return role === "AXTextArea";
}

function isCodexComposer(role, desc, title, placeholder) {
  if (role !== "AXTextArea" && role !== "AXTextField") return false;
  if (/搜索|search|filter|查找/i.test(`${desc} ${title} ${placeholder}`)) return false;
  if (/随心输入|ask anything|message|prompt|输入|回复|follow.?up|reply/i.test(`${desc} ${title} ${placeholder}`)) return true;
  return role === "AXTextArea";
}

function parseAntigravityWebTitle(webAreaTitle) {
  // Real format observed: "<Conversation Title> - <project-name> - Antigravity"
  // or "<project-name> - Antigravity" / "Antigravity"
  const raw = normalizeLabel(webAreaTitle);
  if (!raw) return { title: "", project: "", isBlank: false };
  const stripped = raw.replace(/\s*[-–—]\s*Antigravity\s*$/i, "").trim();
  if (!stripped || /^Antigravity$/i.test(stripped)) {
    return { title: "", project: "", isBlank: true };
  }
  const idx = stripped.lastIndexOf(" - ");
  if (idx > 0) {
    const title = stripped.slice(0, idx).trim();
    const project = stripped.slice(idx + 3).trim();
    const isBlank = /^new conversation$/i.test(title) || /^新对话$/i.test(title);
    return { title, project, isBlank };
  }
  return { title: stripped, project: "", isBlank: /^new conversation$/i.test(stripped) };
}

// The standalone client exposes these links to assistive technologies. Read the
// selected link identity only; never contact the embedded web server.
function desktopRoute(ax, el) {
  try {
    const href = ax.getText(el, "AXURL") || ax.getText(el, "AXValue");
    const url = new URL(href);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return {};
    return { id: /^\/c\/([a-f\d-]{36})\/?$/i.exec(url.pathname)?.[1],
      blank: url.pathname === "/", projectId: url.searchParams.get("project") };
  } catch { return {}; }
}

function inspectAntigravitySidebar(ax, win) {
  const { found } = ax.walkTree(win, el => {
    const label = ax.getText(el, "AXDescription") || ax.getText(el, "AXTitle");
    return label === "Sidebar" ? ax.retain(el) : null;
  });
  const projects = [], sessions = [];
  if (found) {
    let name = "";
    try {
      ax.walkTree(found, el => {
        const role = ax.getText(el, "AXRole");
        const label = ax.getText(el, "AXDescription") || ax.getText(el, "AXTitle");
        if (role === "AXHeading") {
          const heading = ax.walkTree(el, n => ax.getText(n, "AXRole") === "AXButton"
            && (ax.getText(n, "AXTitle") || ax.getText(n, "AXDescription")));
          name = heading.found || label;
        }
        if (role === "AXLink") {
          const route = desktopRoute(ax, el);
          if (route.blank && route.projectId && name) projects.push({ name, id: route.projectId });
          if (route.id && label) sessions.push({ title: label, id: route.id, projectName: name, projectId: route.projectId });
        }
        return null;
      });
    } finally { ax.release(found); }
  }
  return { projects, sessions };
}

function modelLabel(label, clientType, knownModels = null) {
  const agy = /^(?:Select model, current:|选择模型，当前[：:]|選擇模型，目前[：:])\s*(.+)$/i.exec(label);
  if (agy) return splitModelLabel(agy[1]);
  if (clientType === "codex") {
    const parsed = splitModelLabel(label);
    if (!parsed.effort || !parsed.model || parsed.model.length > 56 || /[，。！？!?:：]/.test(parsed.model)) return null;
    if (Array.isArray(knownModels) && knownModels.some(name => comparable(name) === comparable(parsed.model))) {
      return parsed;
    }
    if (/^(?:GPT[- .]|Codex[ -][\w.]|o\d|Claude\b|Gemini\b|DeepSeek\b|Qwen\b|Kimi\b|MiniMax\b)/i.test(parsed.model)) {
      return parsed;
    }
  }
  return null;
}

function nativeLabel(ax, el) {
  return normalizeLabel(ax.getText(el, "AXTitle") || ax.getText(el, "AXDescription"));
}

function findUniqueNode(ax, root, predicate) {
  let selected;
  ax.walkTree(root, el => {
    if (!predicate(el)) return null;
    if (selected) {
      ax.release(selected);
      selected = null;
      return true;
    }
    selected = ax.retain(el);
    return null;
  });
  return selected;
}

function pressNode(ax, node) {
  if (!node) return false;
  try {
    return ax.getBool(node, "AXEnabled") !== false && ax.performAction(node, ax.cfStr("AXPress")) === 0;
  } finally { ax.release(node); }
}

function codexModelPopover(ax, root, knownModels = null) {
  return findUniqueNode(ax, root, el => {
    const label = nativeLabel(ax, el);
    return ax.getText(el, "AXRole") === "AXGroup"
      && (/^(选择推理强度|選擇推理強度|Select reasoning effort|Choose reasoning effort|选择模型|選擇模型|Select model|Choose model)$/i.test(label)
        || Boolean(modelLabel(label, "codex", knownModels)));
  });
}

function readCodexSlider(ax, popover, knownModels = null) {
  const { found } = ax.walkTree(popover, el => {
    if (ax.getText(el, "AXRole") !== "AXStaticText") return null;
    const raw = normalizeLabel(ax.getText(el, "AXValue"));
    if (!raw) return null;
    const text = raw.split(/[，,]/, 1)[0].trim();
    const parsed = modelLabel(text, "codex", knownModels);
    if (parsed) return parsed;
    const effortOnly = normalizeEffort(text);
    if (effortOnly && raw !== text) return { model: "", effort: effortOnly };
    return null;
  });
  return found;
}

function switchCodexModel(ax, app, root, wanted, initialSelection, knownModels = null) {
  const isForeground = () => ax.isAppFrontmost(app);
  const open = () => {
    if (!isForeground()) return null;
    const picker = modelPicker(ax, root, false, "codex", knownModels);
    if (!picker || !pressNode(ax, picker.el)) return null;
    sleepSync(200);
    return codexModelPopover(ax, root, knownModels);
  };
  const close = () => {
    const expanded = codexModelPopover(ax, root, knownModels);
    if (expanded) {
      ax.release(expanded);
      if (isForeground()) ax.sendKey(KEYCODE_ESCAPE);
    }
  };
  const menuItem = (popover, match) => findUniqueNode(ax, popover, el =>
    ax.getText(el, "AXRole") === "AXMenuItem" && match(nativeLabel(ax, el)));
  let menu = open();
  if (!menu) return false;
  let previous = initialSelection;
  try {
    if (wanted.model && !matchesModel({ model: wanted.model }, previous)) {
      if (!pressNode(ax, menuItem(menu, label => /^(选择模型|選擇模型|Select model|Choose model)$/i.test(label)))) return false;
      ax.release(menu);
      menu = null;
      sleepSync(220);
      menu = codexModelPopover(ax, root, knownModels);
      if (!menu || !isForeground()) return false;
      const targetModelNode = menuItem(menu, label => comparable(label) === comparable(wanted.model))
        || menuItem(menu, label => comparable(cleanModelPickerLabel(label)) === comparable(wanted.model));
      if (!pressNode(ax, targetModelNode)) return false;
      ax.release(menu);
      menu = null;
      let current;
      for (let attempt = 0; attempt < 6; attempt++) {
        sleepSync(180);
        // The model submenu returns to the open effort popover. The collapsed
        // picker label is replaced by "Select reasoning effort" in this state.
        const expanded = codexModelPopover(ax, root, knownModels);
        if (expanded) {
          current = readCodexSlider(ax, expanded, knownModels);
          ax.release(expanded);
          if (matchesModel({ model: wanted.model }, current)) break;
        }
        const next = modelPicker(ax, root, false, "codex", knownModels);
        if (next) ax.release(next.el);
        current = next?.selection || current;
        if (matchesModel({ model: wanted.model }, current)) break;
      }
      if (matchesModel(wanted, current)) return true;
      if (!matchesModel({ model: wanted.model }, current)) return false;
      previous = current;
      menu = codexModelPopover(ax, root, knownModels) || open();
      if (!menu) return false;
    }
    if (!wanted.effort) return true;
    const wantedEffort = normalizeEffort(wanted.effort);
    const directEffortNode = menuItem(menu, label => normalizeEffort(cleanModelPickerLabel(label)) === wantedEffort);
    if (directEffortNode && pressNode(ax, directEffortNode)) {
      sleepSync(180);
      const afterDirect = modelPicker(ax, root, false, "codex", knownModels);
      if (afterDirect) ax.release(afterDirect.el);
      if (matchesModel(wanted, afterDirect?.selection)) return true;
    }
    const effortOrder = wanted.efforts?.length ? wanted.efforts : ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
    const sliderRead = readCodexSlider(ax, menu, knownModels);
    let actual = sliderRead ? { model: sliderRead.model || previous?.model || wanted.model, effort: sliderRead.effort } : previous;
    if (!actual) return false;
    const slider = menuItem(menu, label => /^(强度|強度|Effort|Reasoning effort)$/i.test(label));
    if (!slider) return false;
    try {
      ax.setAttr(slider, ax.cfStr("AXFocused"), ax.cfTrue);
      for (let i = 0; i < 8 && !matchesModel(wanted, actual); i++) {
        const from = effortOrder.indexOf(normalizeEffort(actual.effort));
        const to = effortOrder.indexOf(wantedEffort);
        if (!isForeground() || from < 0 || to < 0 || from === to || ax.getBool(slider, "AXFocused") !== true) return false;
        ax.sendKey(to > from ? KEYCODE_RIGHT : KEYCODE_LEFT);
        sleepSync(180);
        const nextRead = readCodexSlider(ax, menu, knownModels);
        if (!nextRead || normalizeEffort(nextRead.effort) === normalizeEffort(actual.effort)) return false;
        actual = { model: nextRead.model || actual.model, effort: nextRead.effort };
      }
      return matchesModel(wanted, actual);
    } finally { ax.release(slider); }
  } finally {
    if (menu) ax.release(menu);
    close();
  }
}

function modelPicker(ax, root, expandedOnly = false, clientType = "antigravity", knownModels = null) {
  const { found } = ax.walkTree(root, el => {
    const label = normalizeLabel(ax.getText(el, "AXDescription") || ax.getText(el, "AXTitle"));
    const current = modelLabel(label, clientType, knownModels);
    if (!current) return null;
    const role = ax.getText(el, "AXRole");
    const roles = expandedOnly ? ["AXGroup", "AXMenu"] : ["AXPopUpButton", "AXButton"];
    if (!roles.includes(role)) return null;
    return { el: ax.retain(el), role, selection: current };
  });
  return found;
}

function findEffortSubmenu(ax, root, modelLabelText, outerMenuEl) {
  const byTitle = findUniqueNode(ax, root, el =>
    el !== outerMenuEl && ax.getText(el, "AXRole") === "AXMenu"
    && (nativeLabel(ax, el) === modelLabelText || comparable(cleanModelPickerLabel(nativeLabel(ax, el))) === comparable(cleanModelPickerLabel(modelLabelText))));
  if (byTitle) return byTitle;
  return findUniqueNode(ax, root, el => {
    if (el === outerMenuEl || ax.getText(el, "AXRole") !== "AXMenu") return false;
    let effortItems = 0;
    ax.walkTree(el, child => {
      if (ax.getText(child, "AXRole") === "AXMenuItem" && normalizeEffort(cleanModelPickerLabel(nativeLabel(ax, child)))) {
        effortItems += 1;
      }
      return effortItems >= 2 ? true : null;
    }, { maxDepth: 4, maxNodes: 24, timeoutMs: 250 });
    return effortItems >= 2;
  });
}

function readSubmenuEfforts(ax, submenu) {
  const efforts = [];
  const seen = new Set();
  ax.walkTree(submenu, el => {
    if (ax.getText(el, "AXRole") !== "AXMenuItem") return null;
    if (ax.getBool(el, "AXEnabled") === false) return null;
    const eff = normalizeEffort(cleanModelPickerLabel(nativeLabel(ax, el)));
    if (eff && !seen.has(eff)) {
      seen.add(eff);
      efforts.push(eff);
    }
    return null;
  }, { maxDepth: 4, maxNodes: 30, timeoutMs: 300 });
  return efforts;
}

function inspectModelOptions(ax, root, wanted, app, { inspectSubmenus = false } = {}) {
  const picker = modelPicker(ax, root);
  if (!picker) return { status: "error", error: "The client did not expose a readable model selector." };
  const current = picker.selection;
  const choices = [];
  let matching;
  const open = ax.performAction(picker.el, ax.cfStr("AXPress"));
  ax.release(picker.el);
  if (open !== 0) return { status: "error", current, error: "Could not open the client model picker." };
  sleepSync(220);
  const menu = modelPicker(ax, root, true);
  if (!menu) return { status: "error", current, choices, error: "Client model menu could not be verified." };
  let modelRow;
  let modelLabelText = "";
  let ambiguousModel = false;
  let matchedUnavailable = null;
  const choiceRows = [];
  const UNAVAILABLE_HINT_RE = /\b(?:unavailable|not available|disabled|quota exceeded|limit reached|out of quota|upgrade to use)\b|不可用|暂不可用|已禁用|额度不足|配额已满/i;
  ax.walkTree(menu.el, el => {
    const role = ax.getText(el, "AXRole");
    if (!["AXMenuItem", "AXRadioButton", "AXOption", "AXMenuItemRadio"].includes(role)) return null;
    const rawLabel = nativeLabel(ax, el);
    const helpText = normalizeLabel(ax.getText(el, "AXHelp") || ax.getText(el, "AXRoleDescription") || "");
    const label = cleanModelPickerLabel(rawLabel);
    if (!label || /^(?:View Usage|查看用量|用量)$/i.test(label) || normalizeEffort(label)) return null;
    const candidate = splitModelLabel(label);
    const axEnabled = ax.getBool(el, "AXEnabled") !== false && ax.getBool(el, "AXDisabled") !== true;
    const unavailableMatch = UNAVAILABLE_HINT_RE.exec(`${rawLabel} ${helpText}`);
    const available = Boolean(axEnabled && !unavailableMatch);
    const unavailableReason = !axEnabled ? "disabled_in_client" : (unavailableMatch ? unavailableMatch[0] : "");
    const entry = {
      ...candidate,
      available,
      ...(unavailableReason ? { unavailableReason } : {}),
      efforts: candidate.effort ? [candidate.effort] : [],
    };
    choices.push(entry);
    if (!wanted && inspectSubmenus && available && !candidate.effort) {
      choiceRows.push({ entry, rawLabel, frame: ax.getFrame(el) });
    }
    if (wanted && comparable(wanted.model || current.model) === comparable(candidate.model)) {
      if (!available) {
        matchedUnavailable = entry;
        return null;
      }
      if (modelRow) {
        ambiguousModel = true;
        return true;
      }
      modelRow = ax.retain(el);
      modelLabelText = rawLabel;
      if (matchesModel(wanted, candidate)) matching = ax.retain(el);
    }
    return null;
  }, { maxNodes: 160, timeoutMs: 1200 });

  if (!wanted && inspectSubmenus && choiceRows.length && app && ax.isAppFrontmost(app)) {
    for (const row of choiceRows) {
      if (isCancelled() || !ax.isAppFrontmost(app) || !row.frame) break;
      ax.hoverAt(row.frame.x + row.frame.width / 2, row.frame.y + row.frame.height / 2);
      sleepSync(150);
      const submenu = findEffortSubmenu(ax, root, row.rawLabel, menu.el);
      if (submenu) {
        try {
          const efforts = readSubmenuEfforts(ax, submenu);
          if (efforts.length) row.entry.efforts = efforts;
        } finally { ax.release(submenu); }
      }
    }
  }

  if (!ambiguousModel && modelRow && !matching && wanted?.effort && app && ax.isAppFrontmost(app)) {
    const frame = ax.getFrame(modelRow);
    if (frame) {
      ax.hoverAt(frame.x + frame.width / 2, frame.y + frame.height / 2);
      for (let attempt = 0; attempt < 5 && !matching && !isCancelled(); attempt++) {
        sleepSync(150);
        const submenu = findEffortSubmenu(ax, root, modelLabelText, menu.el);
        if (!submenu) continue;
        try {
          matching = findUniqueNode(ax, submenu, el => ax.getText(el, "AXRole") === "AXMenuItem"
            && ax.getBool(el, "AXEnabled") !== false
            && normalizeEffort(cleanModelPickerLabel(nativeLabel(ax, el))) === normalizeEffort(wanted.effort));
        } finally { ax.release(submenu); }
      }
    }
  }
  ax.release(menu.el);
  if (modelRow) ax.release(modelRow);
  if (matching) {
    if (!ambiguousModel && (!app || ax.isAppFrontmost(app))) {
      pressNode(ax, matching);
      sleepSync(220);
      const after = modelPicker(ax, root);
      if (after) ax.release(after.el);
      if (matchesModel({ ...wanted, model: wanted.model || current.model }, after?.selection)) {
        return { status: "ok", current: after.selection, choices };
      }
    } else ax.release(matching);
  }
  const expanded = modelPicker(ax, root, true);
  if (expanded) {
    const closed = ax.performAction(expanded.el, ax.cfStr("AXCancel")) === 0;
    ax.release(expanded.el);
    if (!closed && app && ax.isAppFrontmost(app)) ax.sendKey(KEYCODE_ESCAPE);
  }
  if (wanted && (matchedUnavailable || !modelRow)) {
    return {
      status: "error",
      unavailable: true,
      current,
      choices,
      error: matchedUnavailable
        ? `Model "${matchedUnavailable.model}" is currently unavailable or disabled in the client menu.`
        : `Requested model "${wanted.model || current.model}" was not found among available models in the client menu.`,
    };
  }
  return wanted ? { status: "error", current, choices, error: "The exact model and effort could not be selected and verified." }
    : { status: "ok", current, choices };
}

function inspectSnapshot(ax, { bundleId, clientType, knownModels = null }) {
  const trusted = Boolean(ax.isTrusted());
  const running = ax.findRunningApp(bundleId);
  if (!running || running.pid <= 0) {
    return { status: "ok", trusted, running: false, pid: null, windows: [] };
  }
  if (!trusted) {
    return {
      status: "ok",
      trusted: false,
      running: true,
      pid: running.pid,
      isHidden: running.isHidden,
      isActive: running.isActive,
      windows: [],
    };
  }

  const axApp = ax.createApp(running.pid);
  if (!axApp) return { status: "ok", trusted, running: true, targetUnavailable: true, pid: running.pid, windows: [] };

  try {
    ax.enableManualAccessibility(axApp);
    const wins = ax.getAppWindows(axApp);
    const result = {
      status: "ok",
      trusted: true,
      running: true,
      pid: running.pid,
      isHidden: running.isHidden,
      isActive: running.isActive,
      windowCount: wins.length,
      targetUnavailable: wins.length === 0,
      activeWindowTitle: "",
      webAreaTitle: "",
      activeConversationTitle: "",
      activeProjectName: "",
      isBlankDraft: false,
      hasComposer: false,
      composerHint: "",
      sidebarProjects: [],
      sidebarSessions: [],
    };

    const primary = wins.find((w) => w.subrole === "AXStandardWindow") || wins[0];
    if (primary) {
      result.activeWindowTitle = primary.title;
      const seenProjects = new Set();
      const seenSessions = new Set();
      const staticTexts = [];
      const projectPickers = new Set();
      let route = {};
      let breadcrumbProject = "";
      let blankSignals = 0;
      let isGenerating = false;

      ax.walkTree(primary.el, (el, depth) => {
        const role = ax.getText(el, "AXRole");
        const title = ax.getText(el, "AXTitle");
        const desc = ax.getText(el, "AXDescription");
        const ph = ax.getText(el, "AXPlaceholderValue");
        const label = normalizeLabel(title || desc);

        if (["AXButton", "AXPopUpButton"].includes(role) && !result.currentModel) {
          result.currentModel = modelLabel(label, clientType, knownModels);
        }

        if (role === "AXWebArea" && title && !result.webAreaTitle) {
          result.webAreaTitle = title;
          if (clientType === "antigravity") route = desktopRoute(ax, el);
        }
        if (role === "AXButton" && /^(Stop|Stop generating|Cancel|停止|停止生成|中止)$/i.test(label)) {
          isGenerating = true;
        }

        if (clientType === "antigravity") {
          if (isAntigravityComposer(role, desc, title, ph) && !result.hasComposer) {
            result.hasComposer = true;
            result.composerHint = desc || title || ph || "Message input";
          }
          if (role === "AXButton" && /^Conversation:\s*/i.test(label)) {
            const convTitle = label.replace(/^Conversation:\s*/i, "").trim();
            if (convTitle && seenSessions.has(convTitle)) (result.duplicateTitles ||= []).push(convTitle);
            if (convTitle && !seenSessions.has(convTitle)) {
              seenSessions.add(convTitle);
              result.sidebarSessions.push({ title: convTitle, label });
            }
          }
          if ((role === "AXLink" || role === "AXButton") && /^Project:\s*/i.test(label)) {
            const proj = label.replace(/^Project:\s*/i, "").trim();
            breadcrumbProject = proj;
            if (proj && !seenProjects.has(proj)) {
              seenProjects.add(proj);
              result.sidebarProjects.push(proj);
            }
          }
        } else if (clientType === "codex") {
          if (role === "AXPopUpButton" && label && ax.getFrame(el)) projectPickers.add(label);
          if (isCodexComposer(role, desc, title, ph) && !result.hasComposer) {
            result.hasComposer = true;
            result.composerHint = desc || title || ph || "Composer";
          }
          if (role === "AXStaticText") {
            const val = normalizeLabel(ax.getText(el, "AXValue"));
            if (val) {
              if (staticTexts.length < 120) staticTexts.push(val);
              if (/^(你想让我们在|中构建什么？|What would you like to build|Let'?s build|开始构建)/i.test(val)) {
                blankSignals += 1;
              }
            }
          }
          if (role === "AXButton" && label) {
            const newChatMatch = /^在\s+(.+?)\s+中开始新聊天$|^Start new chat in\s+(.+)$/i.exec(label);
            if (newChatMatch) {
              const proj = (newChatMatch[1] || newChatMatch[2] || "").trim();
              if (proj && !seenProjects.has(proj)) {
                seenProjects.add(proj);
                result.sidebarProjects.push(proj);
              }
            } else if (
              depth >= 29
              && label.length >= 2
              && label.length <= 120
              && !/^(置顶聊天|归档聊天|删除|更多|新聊天|首页|图像|定时任务|资料库|插件|代码审查|站点|项目|添加新项目|有可用更新|不在项目中工作|添加文件等内容|听写|开始新的语音聊天|帮我批准|完全访问|自动批准|Pin chat|Archive chat|New chat|Settings|Send|Stop|Dictate|Attach|Voice|Start voice chat|Work outside a project)$/i.test(label)
              && !seenProjects.has(label)
            ) {
              if (!seenSessions.has(label)) {
                seenSessions.add(label);
                result.sidebarSessions.push({ title: label, label });
              }
            }
          }
        }
        return null;
      });

      result.isGenerating = isGenerating;
      if (clientType === "codex") {
        // Remove project-folder header buttons that were visited before their "Start new chat in <proj>" child.
        result.sidebarSessions = result.sidebarSessions.filter((s) => !seenProjects.has(s.title));
      }

      if (clientType === "antigravity") {
        const parsed = parseAntigravityWebTitle(result.webAreaTitle || result.activeWindowTitle);
        const sidebar = inspectAntigravitySidebar(ax, primary.el);
        result.projectLinks = sidebar.projects;
        if (sidebar.sessions.length) result.sidebarSessions = sidebar.sessions;
        result.sidebarProjects = [...new Set([...result.sidebarProjects, ...sidebar.projects.map(p => p.name)])];
        result.activeSessionId = route.id || "";
        result.activeProjectId = route.projectId || "";
        result.activeProjectName = sidebar.projects.find(p => p.id === route.projectId)?.name || parsed.project || breadcrumbProject;
        result.isBlankDraft = !route.id && (parsed.isBlank || (route.blank && Boolean(route.projectId) && result.hasComposer));
        result.activeConversationTitle = result.isBlankDraft ? "" : parsed.title;
      } else if (clientType === "codex") {
        // First check whether an existing sidebar conversation is visibly open in the main pane
        // (its title appears both in the sidebar and the main thread header).
        let matchedActiveTitle = "";
        for (const sess of result.sidebarSessions) {
          const hits = staticTexts.filter((s) => s === sess.title).length;
          if (hits >= 2) {
            matchedActiveTitle = sess.title;
            break;
          }
        }
        // Historical threads opened via `codex://threads/<id>` may not appear in the currently
        // visible sidebar slice, so fall back to the authoritative window/web-area thread title.
        if (!matchedActiveTitle && !blankSignals) {
          const headerTitle = normalizeLabel(result.webAreaTitle || result.activeWindowTitle);
          if (headerTitle && !/^(?:Codex|ChatGPT|New thread|New chat|新聊天|新对话|新對話)$/i.test(headerTitle)) {
            matchedActiveTitle = headerTitle;
          }
        }
        if (matchedActiveTitle && !blankSignals) {
          result.isBlankDraft = false;
          result.activeConversationTitle = matchedActiveTitle;
        } else {
          result.isBlankDraft = blankSignals > 0 && result.hasComposer;
          if (result.isBlankDraft) {
            const selectedProjects = result.sidebarProjects.filter(project => projectPickers.has(project));
            if (selectedProjects.length === 1) result.activeProjectName = selectedProjects[0];
            result.activeConversationTitle = "";
          }
        }
      }
    }

    for (const w of wins) ax.release(w.el);
    return result;
  } finally {
    ax.release(axApp);
  }
}

function findButtonByTitle(ax, winEl, matcher) {
  const { found } = ax.walkTree(winEl, (el) => {
    const role = ax.getText(el, "AXRole");
    if (role !== "AXButton" && role !== "AXLink") return null;
    const label = normalizeLabel(ax.getText(el, "AXTitle") || ax.getText(el, "AXDescription"));
    if (label && matcher(label, el)) return ax.retain(el);
    return null;
  });
  return found;
}

function findComposerElement(ax, winEl, clientType) {
  const { found } = ax.walkTree(winEl, (el) => {
    const role = ax.getText(el, "AXRole");
    const desc = ax.getText(el, "AXDescription");
    const title = ax.getText(el, "AXTitle");
    const ph = ax.getText(el, "AXPlaceholderValue");
    const ok = clientType === "antigravity"
      ? isAntigravityComposer(role, desc, title, ph)
      : isCodexComposer(role, desc, title, ph);
    if (ok) return ax.retain(el);
    return null;
  });
  return found;
}

function focusSessionWindow(ax, { bundleId, clientType, targetTitle, targetId, isBlankDraft }) {
  if (!ax.isTrusted()) return { status: "needs_accessibility" };
  const running = ax.findRunningApp(bundleId);
  if (!running || running.pid <= 0) return { status: "app_not_running" };

  const axApp = ax.createApp(running.pid);
  if (!axApp) return { status: "unavailable" };

  try {
    ax.enableManualAccessibility(axApp);
    ax.activateRunningApp(running, bundleId, axApp);
    for (let i = 0; i < 10; i++) {
      sleepSync(180);
      if (ax.isAppFrontmost(axApp)) break;
    }
    const wins = ax.getAppWindows(axApp);
    const primary = wins.find((w) => w.subrole === "AXStandardWindow") || wins[0];
    if (!primary) return { status: "window_not_found" };
    ax.performAction(primary.el, ax.cfStr("AXRaise"));
    ax.setAttr(primary.el, ax.cfStr("AXMain"), ax.cfTrue);
    sleepSync(140);

    let switched = false;
    if (targetTitle && !isBlankDraft) {
      const needle = normalizeLabel(targetTitle).toLowerCase();
      const btn = findButtonByTitle(ax, primary.el, (label, el) => {
        if (targetId) return desktopRoute(ax, el).id === targetId;
        const clean = label.replace(/^Conversation:\s*/i, "").trim().toLowerCase();
        return clean === needle;
      });
      if (btn) {
        ax.performAction(btn, ax.cfStr("AXPress"));
        ax.release(btn);
        switched = true;
        sleepSync(350);
      }
    }
    for (const w of wins) ax.release(w.el);
    const after = inspectSnapshot(ax, { bundleId, clientType });
    const matched = isBlankDraft ? after.isBlankDraft : targetId ? after.activeSessionId === targetId : Boolean(targetTitle && after.activeConversationTitle === targetTitle);
    return { status: matched ? "ok" : "error", switched, frontmost: ax.isAppFrontmost(axApp),
      ...(matched ? {} : { error: "Could not verify the focused conversation." }) };
  } finally {
    ax.release(axApp);
  }
}

function createProjectDraft(ax, { bundleId, clientType, project, cwd }) {
  if (!ax.isTrusted() || !project) return { status: "error", error: "Project and Accessibility access required." };
  const running = ax.findRunningApp(bundleId);
  if (!running) return { status: "error", error: "Open the desktop client first." };
  const app = ax.createApp(running.pid);
  if (!app) return { status: "error", error: "Desktop accessibility handle unavailable." };
  const callerPrevApp = ax.getFrontmostApp();
  const wasFrontmost = ax.isAppFrontmost(app);
  const shouldRestore = !wasFrontmost && Boolean(callerPrevApp && callerPrevApp.pid && callerPrevApp.pid !== running.pid);
  let activatedByUs = false;
  let windows = [];
  try {
    ax.enableManualAccessibility(app);
    if (!wasFrontmost) {
      ax.activateRunningApp(running, bundleId, app);
      activatedByUs = true;
      for (let i = 0; i < 12 && !isCancelled(); i++) {
        sleepSync(80);
        if (ax.isAppFrontmost(app)) break;
      }
    }
    windows = ax.getAppWindows(app);
    const win = windows.find(w => w.subrole === "AXStandardWindow") || windows[0];
    if (!win || !ax.isAppFrontmost(app)) return { status: "error", error: "Client window unavailable." };
    const snap = () => inspectSnapshot(ax, { bundleId, clientType });
    const before = snap();
    const matches = s => s.isBlankDraft && s.activeProjectName === project && s.hasComposer;
    if (matches(before)) return { status: "ok", sessionKey: clientType + ":active-draft", existingBlank: true };
    if (clientType === "codex" && typeof cwd === "string" && cwd.startsWith("/")) {
      const url = new URL("codex://new");
      url.searchParams.set("path", cwd);
      try { execFileSync("/usr/bin/open", ["-b", bundleId, url.href], { timeout: 5000 }); } catch {}
      for (let attempt = 0; attempt < 8 && !isCancelled(); attempt++) {
        sleepSync(220);
        if (matches(snap())) return { status: "ok", sessionKey: "codex:active-draft", project, cwd };
      }
      return { status: "error", error: "Codex opened the draft link, but the selected project could not be verified." };
    }

    const labels = clientType === "codex"
      ? [`Start new chat in ${project}`, `在 ${project} 中开始新聊天`]
      : [`Project: ${project}`];
    const links = before.projectLinks?.filter(p => p.name === project) || [];
    if (links.length > 1) return { status: "error", error: "Multiple registered projects have this name." };
    const button = findButtonByTitle(ax, win.el, (label, el) => {
      if (links.length) {
        const route = desktopRoute(ax, el);
        return label === "New Conversation in Project" && route.blank && route.projectId === links[0].id;
      }
      return labels.includes(label);
    });
    if (!button) return { status: "error", error: "The exact project is not available in the desktop sidebar." };
    try {
      const code = ax.performAction(button, ax.cfStr("AXPress"));
      if (code !== 0) {
        return { status: "error", error: `Client rejected the project control (AX ${code}).` };
      }
    } finally { ax.release(button); }
    sleepSync(320);
    let selected = snap();
    for (let attempt = 0; !matches(selected) && clientType === "codex" && attempt < 4 && !isCancelled(); attempt++) {
      sleepSync(240);
      selected = snap();
    }
    if (!matches(selected) && clientType === "antigravity" && selected.activeProjectName === project && ax.isAppFrontmost(app)) {
      ax.sendKey(45, K_CG_EVENT_FLAG_MASK_COMMAND); // Official macOS New Conversation shortcut.
      sleepSync(300);
    }
    if (!matches(selected) && !matches(snap())) return { status: "error", error: "Could not verify a blank desktop conversation in the selected project." };
    return { status: "ok", sessionKey: clientType + ":active-draft", project };
  } finally {
    for (const w of windows) ax.release(w.el);
    ax.release(app);
    if (activatedByUs && shouldRestore) {
      ax.restoreFrontmostApp(callerPrevApp, running.pid);
    }
  }
}

function checkConversationContainsSnippet(ax, winEl, snippet) {
  const needle = normalizeLabel(snippet).toLowerCase();
  if (!needle) return false;
  const { found } = ax.walkTree(winEl, (el) => {
    const role = ax.getText(el, "AXRole");
    if (role === "AXTextArea" || role === "AXTextField") return null;
    const text = normalizeLabel(ax.getText(el, "AXValue") || ax.getText(el, "AXTitle") || ax.getText(el, "AXDescription")).toLowerCase();
    if (text && text.includes(needle)) return true;
    return null;
  }, { maxDepth: 42, maxNodes: 5200, timeoutMs: 2200 });
  return Boolean(found);
}

function composerText(ax, composer, window) {
  const text = ax.readElementTextDeep(composer);
  const description = normalizeLabel(ax.getText(composer, "AXDescription"));
  const placeholder = normalizeLabel(ax.getText(composer, "AXPlaceholderValue"));
  if (text && (text === placeholder || text === description && /^(随心输入|隨心輸入|Ask anything|Type a prompt)$/i.test(description))) return "";
  if (text === description && /^(?:和\s*Codex\s*一起工作|與\s*Codex\s*一起工作|Work with Codex)$/i.test(description)) {
    // The current Codex rich-text composer exposes its placeholder as an AX
    // value. A real draft with the same wording still has an enabled Send.
    const { found: canSend } = ax.walkTree(window, el => ax.getText(el, "AXRole") === "AXButton"
      && /^(?:Send(?: message)?|发送(?:消息)?|發送(?:訊息)?)(?:$|\s*[（(])/i.test(nativeLabel(ax, el))
      && ax.getBool(el, "AXEnabled") !== false);
    if (!canSend) return "";
  }
  return text;
}

function ensureBlankDraftInForeground(ax, { bundleId, clientType, project, cwd, winEl, app, knownModels }) {
  const snapOpts = { bundleId, clientType, knownModels };
  const snap = () => inspectSnapshot(ax, snapOpts);
  const before = snap();
  const matches = s => s.isBlankDraft && (!project || s.activeProjectName === project) && s.hasComposer;
  if (matches(before)) return { status: "ok", snap: before, existingBlank: true };

  if (clientType === "codex" && typeof cwd === "string" && cwd.startsWith("/")) {
    const url = new URL("codex://new");
    url.searchParams.set("path", cwd);
    try { execFileSync("/usr/bin/open", ["-b", bundleId, url.href], { timeout: 5000 }); } catch {}
    for (let attempt = 0; attempt < 10 && !isCancelled(); attempt++) {
      sleepSync(200);
      const next = snap();
      if (matches(next)) return { status: "ok", snap: next };
    }
    return { status: "error", deliveryStatus: "session_not_found", error: `Codex opened the draft link for "${project}", but the selected project could not be verified.` };
  }

  const labels = clientType === "codex"
    ? [`Start new chat in ${project}`, `在 ${project} 中开始新聊天`]
    : [`Project: ${project}`];
  const links = before.projectLinks?.filter(p => p.name === project) || [];
  if (links.length > 1) return { status: "error", deliveryStatus: "session_mismatch", error: "Multiple registered projects have this name." };
  const button = findButtonByTitle(ax, winEl, (label, el) => {
    if (links.length) {
      const route = desktopRoute(ax, el);
      return label === "New Conversation in Project" && route.blank && route.projectId === links[0].id;
    }
    return labels.includes(label);
  });
  if (!button) return { status: "error", deliveryStatus: "session_not_found", error: `Project "${project}" was not found in the ${clientType} sidebar.` };
  try {
    const code = ax.performAction(button, ax.cfStr("AXPress"));
    if (code !== 0) return { status: "error", deliveryStatus: "session_not_found", error: `Client rejected the project control (AX ${code}).` };
  } finally { ax.release(button); }

  sleepSync(300);
  let selected = snap();
  for (let attempt = 0; !matches(selected) && attempt < 5 && !isCancelled(); attempt++) {
    sleepSync(220);
    selected = snap();
  }
  if (!matches(selected) && clientType === "antigravity" && selected.activeProjectName === project && ax.isAppFrontmost(app)) {
    ax.sendKey(45, K_CG_EVENT_FLAG_MASK_COMMAND); // Cmd+N: official macOS New Conversation shortcut
    for (let attempt = 0; attempt < 5 && !isCancelled(); attempt++) {
      sleepSync(220);
      selected = snap();
      if (matches(selected)) break;
    }
  }
  if (!matches(selected)) {
    return { status: "error", deliveryStatus: "session_verification_failed", error: `Could not verify a new blank conversation in project "${project}".` };
  }
  return { status: "ok", snap: selected };
}

function deliverMessage(ax, {
  bundleId,
  clientType,
  targetTitle,
  targetId,
  isBlankDraft,
  createNewSession = false,
  projectCwd = "",
  expectedProject,
  expectedProjectId,
  expectedSnippet,
  knownModels,
  restoreApp,
  message,
  selection,
  verifyOnly = false,
  allowTitleMatch = false,
}) {
  if (selection?.effort && !normalizeEffort(selection.effort)) {
    return { status: "error", deliveryStatus: "model_not_verified", error: "Unsupported reasoning effort label." };
  }
  if (!ax.isTrusted()) {
    return { status: "error", deliveryStatus: "needs_accessibility", error: "Accessibility permission is required." };
  }
  const running = ax.findRunningApp(bundleId);
  if (!running || running.pid <= 0) {
    return { status: "error", deliveryStatus: "app_not_running", error: `Target app (${bundleId}) is not running.` };
  }

  const axApp = ax.createApp(running.pid);
  if (!axApp) {
    return { status: "error", deliveryStatus: "unavailable", error: "Failed to attach Accessibility handle." };
  }

  const callerPrevApp = ax.getFrontmostApp();
  const wasFrontmost = ax.isAppFrontmost(axApp);
  const restoreTarget = wasFrontmost ? null : callerPrevApp || restoreApp || null;

  let prevClipboard = null;
  let clipboardTouched = false;
  let activatedByUs = false;
  let foregroundStartedAt = 0;
  let outcome = null;
  try {
    ax.enableManualAccessibility(axApp);
    if (!wasFrontmost) {
      foregroundStartedAt = Date.now();
      ax.activateRunningApp(running, bundleId, axApp);
      activatedByUs = true;
      for (let i = 0; i < 16 && !isCancelled(); i++) {
        sleepSync(80);
        if (ax.isAppFrontmost(axApp)) break;
      }
    }
    if (!ax.isAppFrontmost(axApp)) {
      outcome = {
        status: "error",
        deliveryStatus: "activation_failed",
        error: `Could not bring target app (${bundleId}) to the foreground. Aborted before touching clipboard or keyboard.`,
      };
      return outcome;
    }

    const wins = ax.getAppWindows(axApp);
    const primary = wins.find((w) => w.subrole === "AXStandardWindow") || wins[0];
    if (!primary) {
      outcome = { status: "error", deliveryStatus: "window_not_found", error: "No open standard window found for target app." };
      return outcome;
    }
    ax.performAction(primary.el, ax.cfStr("AXRaise"));
    ax.setAttr(primary.el, ax.cfStr("AXMain"), ax.cfTrue);
    sleepSync(90);

    // 1. Verify, create, or switch to the requested conversation in this single foreground transaction.
    const snapOpts = { bundleId, clientType, knownModels };
    let currentSnap = inspectSnapshot(ax, snapOpts);
    const wantTitle = normalizeLabel(targetTitle || "");
    const activeMatchesTitle = (snap) => {
      if (targetId && (snap.activeSessionId || !allowTitleMatch)) return snap.activeSessionId === targetId;
      if (!wantTitle) return true;
      const cur = comparable(snap.activeConversationTitle);
      const target = comparable(wantTitle);
      return Boolean(cur && cur === target);
    };

    if (expectedProjectId && createNewSession && !currentSnap.projectLinks?.some(p => p.name === expectedProject && p.id === expectedProjectId)) {
      for (const w of wins) ax.release(w.el);
      return { status: "error", deliveryStatus: "session_mismatch", error: "Project reference changed." };
    }
    if (createNewSession) {
      const created = ensureBlankDraftInForeground(ax, {
        bundleId,
        clientType,
        project: expectedProject,
        cwd: projectCwd,
        winEl: primary.el,
        app: axApp,
        knownModels,
      });
      if (created.status !== "ok") {
        for (const w of wins) ax.release(w.el);
        outcome = created;
        return outcome;
      }
      currentSnap = created.snap;
    } else if (clientType === "codex" && targetId && !isBlankDraft) {
      for (let attempt = 0; !activeMatchesTitle(currentSnap) && attempt < 12 && !isCancelled(); attempt++) {
        sleepSync(220);
        currentSnap = inspectSnapshot(ax, snapOpts);
      }
    }
    if (isBlankDraft || createNewSession) {
      if (!currentSnap.isBlankDraft || (expectedProject && currentSnap.activeProjectName !== expectedProject)) {
        for (const w of wins) ax.release(w.el);
        outcome = {
          status: "error",
          deliveryStatus: "session_mismatch",
          error: "The target client is no longer on the blank draft conversation. Aborted to avoid sending to the wrong chat.",
        };
        return outcome;
      }
    } else if (wantTitle && !activeMatchesTitle(currentSnap)) {
      const targetComp = comparable(wantTitle);
      const btn = findButtonByTitle(ax, primary.el, (label, el) => {
        if (targetId && !allowTitleMatch) return desktopRoute(ax, el).id === targetId;
        if (clientType === "codex" && allowTitleMatch) return false; // The exact Codex deep link has already been opened.
        const clean = label.replace(/^Conversation:\s*/i, "").trim();
        return comparable(clean) === targetComp;
      });
      if (!btn) {
        for (const w of wins) ax.release(w.el);
        return {
          status: "error",
          deliveryStatus: "session_not_found",
          error: `Could not locate target conversation "${wantTitle}" in sidebar. Aborted automatic send.`,
        };
      }
      ax.performAction(btn, ax.cfStr("AXPress"));
      ax.release(btn);
      // Wait up to 2.4s for the switched conversation to become active & verify!
      let verified = false;
      for (let i = 0; i < 8 && !isCancelled(); i++) {
        sleepSync(300);
        const afterSwitch = inspectSnapshot(ax, snapOpts);
        if (activeMatchesTitle(afterSwitch)) {
          verified = true;
          break;
        }
      }
      if (!verified) {
        for (const w of wins) ax.release(w.el);
        return {
          status: "error",
          deliveryStatus: "session_verification_failed",
          error: `Switched sidebar item for "${wantTitle}", but could not confirm the active conversation identity. Aborted automatic send.`,
        };
      }
    }

    if (expectedSnippet && !checkConversationContainsSnippet(ax, primary.el, expectedSnippet)) {
      for (const w of wins) ax.release(w.el);
      return {
        status: "error",
        deliveryStatus: "session_mismatch",
        error: "Opened conversation did not match the expected historical thread transcript snippet. Aborted to protect target integrity.",
      };
    }

    const sameTarget = snap => !snap.isGenerating
      && (!expectedProjectId || snap.activeProjectId === expectedProjectId)
      && (isBlankDraft ? snap.isBlankDraft : !snap.isBlankDraft && Boolean(targetId || wantTitle) && activeMatchesTitle(snap))
      && (!expectedProject || (clientType === "codex" && !isBlankDraft && !snap.activeProjectName)
        || snap.activeProjectName === expectedProject)
      && (!snap.duplicateTitles?.includes(wantTitle) || Boolean((targetId && snap.activeSessionId === targetId) || expectedSnippet));
    const selected = inspectSnapshot(ax, snapOpts);
    if (!sameTarget(selected)) {
      for (const w of wins) ax.release(w.el);
      return { status: "error", deliveryStatus: "session_mismatch", error: "The desktop target is busy or ambiguous." };
    }

    let observedModels = null;
    if (selection?.model || selection?.effort) {
      const actual = selected.currentModel;
      if (!matchesModel(selection, actual)) {
        let switchRes = null;
        if (clientType === "codex") switchCodexModel(ax, axApp, primary.el, selection, actual, knownModels);
        else if (ax.isAppFrontmost(axApp)) {
          switchRes = inspectModelOptions(ax, primary.el, selection, axApp);
          if (Array.isArray(switchRes?.choices) && switchRes.choices.length) {
            observedModels = switchRes.choices;
          }
          if (switchRes?.unavailable) {
            for (const w of wins) ax.release(w.el);
            outcome = {
              status: "error",
              deliveryStatus: "model_unavailable",
              previousSelection: actual,
              observedModels,
              availableModels: (observedModels || []).filter(c => c.available !== false).map(c => c.model),
              error: switchRes.error,
            };
            return outcome;
          }
        }
        let confirmed;
        for (let attempt = 0; attempt < 5 && !isCancelled(); attempt++) {
          sleepSync(180);
          confirmed = inspectSnapshot(ax, snapOpts);
          if (!sameTarget(confirmed) || matchesModel(selection, confirmed.currentModel)) break;
        }
        if (!confirmed || !sameTarget(confirmed) || !matchesModel(selection, confirmed.currentModel)) {
          for (const w of wins) ax.release(w.el);
          outcome = {
            status: "error",
            deliveryStatus: "model_not_verified",
            previousSelection: actual,
            selectedModel: confirmed?.currentModel || null,
            ...(observedModels ? { observedModels } : {}),
            error: "The client did not verify the requested model and effort in the target conversation.",
          };
          return outcome;
        }
      }
    }

    if (!ax.isAppFrontmost(axApp)) {
      for (const w of wins) ax.release(w.el);
      outcome = { status: "error", deliveryStatus: "activation_failed", error: "The foreground changed before opening the target composer." };
      return outcome;
    }
    if (verifyOnly) {
      const actual = inspectSnapshot(ax, snapOpts);
      for (const w of wins) ax.release(w.el);
      return sameTarget(actual) && matchesModel(selection, actual.currentModel)
        ? { status: "ok", previousSelection: selected.currentModel, selectedModel: actual.currentModel,
          project: actual.activeProjectName, sessionId: actual.activeSessionId || null }
        : { status: "error", error: "Model selection or target changed." };
    }

    if (isCancelled()) {
      for (const w of wins) ax.release(w.el);
      return { status: "error", deliveryStatus: "cancelled", error: "Stopped before writing the message." };
    }
    // 2. Locate and focus the exact composer AXTextArea inside the verified window.
    const composer = findComposerElement(ax, primary.el, clientType);
    if (!composer) {
      for (const w of wins) ax.release(w.el);
      return {
        status: "error",
        deliveryStatus: "composer_not_found",
        error: "Could not locate the message input field inside the target window.",
      };
    }

    try {
      const frame = ax.getFrame(composer);
      let isFocused = ax.getBool(composer, "AXFocused") === true;
      if (!isFocused) {
        ax.setAttr(composer, ax.cfStr("AXFocused"), ax.cfTrue);
        sleepSync(120);
        isFocused = ax.getBool(composer, "AXFocused") === true;
      }
      if (!isFocused && frame) {
        if (!ax.isAppFrontmost(axApp)) return { status: "error", deliveryStatus: "focus_changed", error: "Focus changed before selecting the composer." };
        ax.clickAt(frame.x + Math.min(frame.width * 0.5, 120), frame.y + Math.min(frame.height * 0.5, 24));
        sleepSync(150);
        isFocused = ax.getBool(composer, "AXFocused") === true;
      }
      if (!isFocused) {
        ax.performAction(composer, ax.cfStr("AXPress"));
        sleepSync(120);
        isFocused = ax.getBool(composer, "AXFocused") === true;
      }
      const frontmostNow = ax.isAppFrontmost(axApp);
      if (!isFocused || !frontmostNow) {
        return {
          status: "error",
          deliveryStatus: "composer_not_focused",
          diagnostics: { isFocused, frontmost: frontmostNow, frame },
          error: `Located the composer input, but could not verify active keyboard focus in the foreground app (isFocused=${isFocused}, frontmost=${frontmostNow}). Aborted without pressing Return.`,
        };
      }

      // Accept an exact confirmed draft without touching the clipboard.
      const expectedText = normalizeLabel(message);
      const preText = composerText(ax, composer, primary.el);
      const alreadyInConversation = checkConversationContainsSnippet(ax, primary.el, message);
      if (preText && preText !== expectedText) {
        return { status: "error", deliveryStatus: "draft_not_empty", error: "Composer contains a different draft." };
      }
      let observedComposerText = preText;
      if (!preText) {
        prevClipboard = ax.readClipboardText();
        if (prevClipboard === null) {
          return { status: "error", deliveryStatus: "clipboard_unavailable", error: "Could not preserve clipboard text." };
        }
        ax.writeClipboardText(message);
        clipboardTouched = true;
        sleepSync(50);
        if (isCancelled()) return { status: "error", deliveryStatus: "cancelled", error: "Stopped before pasting the message." };
        if (!ax.isAppFrontmost(axApp) || !ax.getBool(composer, "AXFocused")) {
          return { status: "error", deliveryStatus: "focus_changed", error: "Focus changed before pasting the message." };
        }
        ax.sendKey(KEYCODE_V, K_CG_EVENT_FLAG_MASK_COMMAND);
        for (let i = 0; i < 10 && !isCancelled(); i++) {
          sleepSync(90);
          observedComposerText = composerText(ax, composer, primary.el);
          if (observedComposerText === expectedText) break;
        }
      }
      const pasteVerified = observedComposerText === expectedText;

      if (!pasteVerified) {
        return {
          status: "error",
          deliveryStatus: "paste_not_observed",
          diagnostics: {
            frontmost: ax.isAppFrontmost(axApp),
            isFocused: ax.getBool(composer, "AXFocused") === true,
            preTextLen: preText.length,
            observedComposerTextLen: observedComposerText.length,
            frame,
          },
          error: "Focused composer and sent Cmd+V, but the pasted text was not observed in the composer. Aborted without pressing Return.",
        };
      }

      // 4. Submit with Return and verify composer cleared and/or transcript contains the message.
      if (!ax.isAppFrontmost(axApp) || !ax.getBool(composer, "AXFocused")) {
        return { status: "error", deliveryStatus: "focus_changed", error: "Focus changed before submission." };
      }
      if (composerText(ax, composer, primary.el) !== expectedText) {
        return { status: "error", deliveryStatus: "draft_changed", error: "Composer changed before submission." };
      }
      const ready = inspectSnapshot(ax, snapOpts);
      if (!sameTarget(ready) || (selection?.model || selection?.effort) && !matchesModel(selection, ready.currentModel)
          || !ax.isAppFrontmost(axApp) || !ax.getBool(composer, "AXFocused")
          || composerText(ax, composer, primary.el) !== expectedText) {
        return { status: "error", deliveryStatus: "draft_changed", error: "Target or model changed before submission." };
      }
      if (isCancelled()) return { status: "error", deliveryStatus: "cancelled", error: "Stopped before submission." };
      ax.sendKey(KEYCODE_RETURN, 0);
      let composerCleared = false;
      let verifiedInConversation = false;
      for (let attempt = 0; attempt < 12 && !isCancelled(); attempt++) {
        sleepSync(160);
        const postVal = composerText(ax, composer, primary.el);
        composerCleared = !postVal;
        verifiedInConversation = !alreadyInConversation && checkConversationContainsSnippet(ax, primary.el, message);
        if (composerCleared && verifiedInConversation) break;
      }

      if (!verifiedInConversation || !composerCleared) {
        return {
          status: "error",
          deliveryStatus: "submit_not_verified",
          pasteVerified: true,
          composerCleared: false,
          verifiedInConversation: false,
          error: "Pasted text into composer, but the message could not be verified in the conversation after Return.",
        };
      }

      outcome = {
        status: "ok",
        deliveryStatus: "delivered",
        pasteVerified: true,
        verifiedInConversation,
        composerCleared,
        activeTitle: wantTitle || currentSnap.activeConversationTitle || "",
        previousSelection: selected.currentModel || null,
        selectedModel: ready.currentModel || null,
        ...(observedModels ? { observedModels } : {}),
      };
      return outcome;
    } finally {
      ax.release(composer);
      if (clipboardTouched && prevClipboard !== null) {
        try { if (ax.readClipboardText() === message) ax.writeClipboardText(prevClipboard); } catch {}
      }
      for (const w of wins) ax.release(w.el);
    }
  } finally {
    const foregroundDurationMs = foregroundStartedAt ? Date.now() - foregroundStartedAt : 0;
    let restoreOutcome = null;
    if (activatedByUs && restoreTarget) {
      restoreOutcome = ax.restoreFrontmostApp(restoreTarget, running.pid);
    }
    ax.release(axApp);
    if (outcome && typeof outcome === "object") {
      outcome.foregroundSwitchCount = null;
      outcome.foregroundDurationMs = foregroundDurationMs;
      outcome.focusRestored = Boolean(restoreOutcome?.restored);
      outcome.focusRestoreReason = restoreOutcome?.reason || "";
      outcome.restoredAppBundleId = restoreOutcome?.bundleId || "";
      if (outcome.status === "ok") {
        outcome.deliveryMode = !activatedByUs
          ? "foreground"
          : restoreOutcome?.restored
            ? "brief_foreground_restored"
            : "foreground";
      }
    }
  }
}

function discoverModelOptions(ax, input) {
  let snap = inspectSnapshot(ax, input);
  if (!snap.running || !snap.trusted) return { status: "unavailable", current: null, choices: [] };
  const identityFor = s => ({
    sessionId: s.activeSessionId || null,
    project: s.activeProjectName || "",
    isBlankDraft: s.isBlankDraft,
  });
  if (!input.inspectMenu) {
    if (!snap.currentModel) return { status: "unavailable", current: null, choices: [] };
    return { status: "ok", current: snap.currentModel, choices: [], ...identityFor(snap), evidence: "current-composer" };
  }

  const running = ax.findRunningApp(input.bundleId);
  if (!running || running.pid <= 0) return { status: "unavailable", current: null, choices: [] };
  const app = ax.createApp(running.pid);
  if (!app) return { status: "unavailable", current: null, choices: [] };

  const prevApp = ax.getFrontmostApp();
  const shouldRestore = Boolean(prevApp && prevApp.pid !== running.pid);
  let activatedByUs = false;
  let windows = [];
  try {
    ax.enableManualAccessibility(app);
    if (!ax.isAppFrontmost(app)) {
      ax.activateRunningApp(running, input.bundleId, app);
      activatedByUs = true;
      for (let i = 0; i < 12 && !isCancelled(); i++) {
        sleepSync(90);
        if (ax.isAppFrontmost(app)) break;
      }
      if (!ax.isAppFrontmost(app)) {
        return {
          status: snap.currentModel ? "ok" : "unavailable",
          current: snap.currentModel || null,
          choices: [],
          ...identityFor(snap),
          evidence: "activation-skipped",
        };
      }
    }

    windows = ax.getAppWindows(app);
    const win = windows.find(w => w.subrole === "AXStandardWindow") || windows[0];
    if (!win) return { status: "unavailable", current: snap.currentModel || null, choices: [] };
    ax.performAction(win.el, ax.cfStr("AXRaise"));
    ax.setAttr(win.el, ax.cfStr("AXMain"), ax.cfTrue);
    sleepSync(100);

    snap = inspectSnapshot(ax, input);
    const wantId = input.targetId || "";
    const wantTitle = normalizeLabel(input.targetTitle || "");
    const wantBlank = Boolean(input.isBlankDraft);
    const matchesRequested = (s) => {
      if (wantBlank) return s.isBlankDraft && (!input.expectedProject || s.activeProjectName === input.expectedProject);
      if (wantId) return s.activeSessionId === wantId;
      if (wantTitle) return comparable(s.activeConversationTitle) === comparable(wantTitle);
      return true;
    };

    if ((wantId || wantTitle) && !wantBlank && !matchesRequested(snap)) {
      const targetComp = comparable(wantTitle);
      const btn = findButtonByTitle(ax, win.el, (label, el) => {
        if (wantId) return desktopRoute(ax, el).id === wantId;
        const clean = label.replace(/^Conversation:\s*/i, "").trim();
        return comparable(clean) === targetComp;
      });
      if (!btn) {
        return {
          status: "error",
          current: null,
          choices: [],
          error: `Could not locate target conversation "${wantTitle || wantId}" in ${input.clientType} sidebar.`,
        };
      }
      ax.performAction(btn, ax.cfStr("AXPress"));
      ax.release(btn);
      let switched = false;
      for (let i = 0; i < 8 && !isCancelled(); i++) {
        sleepSync(240);
        snap = inspectSnapshot(ax, input);
        if (matchesRequested(snap)) {
          switched = true;
          break;
        }
      }
      if (!switched) {
        return {
          status: "error",
          current: null,
          choices: [],
          error: "Switched conversation in sidebar, but could not verify the target conversation before reading models.",
        };
      }
    }

    if (!matchesRequested(snap)) {
      return {
        status: "error",
        current: snap.currentModel || null,
        choices: [],
        ...identityFor(snap),
        error: "Target conversation is not active for model inspection.",
      };
    }

    if (!snap.currentModel) return { status: "unavailable", current: null, choices: [], ...identityFor(snap) };
    if (snap.isGenerating) {
      return { status: "ok", current: snap.currentModel, choices: [], ...identityFor(snap), evidence: "current-composer-generating" };
    }
    return {
      ...inspectModelOptions(ax, win.el, null, app, { inspectSubmenus: true }),
      ...identityFor(snap),
    };
  } finally {
    for (const w of windows) ax.release(w.el);
    ax.release(app);
    if (activatedByUs && shouldRestore) {
      ax.restoreFrontmostApp(prevApp, running.pid);
    }
  }
}

function run() {
  const ax = createAxRuntime();
  try {
    const cmd = workerData?.command;
    if (cmd === "models") return discoverModelOptions(ax, workerData);
    if (cmd === "inspect") return inspectSnapshot(ax, workerData);
    if (cmd === "create-project-draft") return createProjectDraft(ax, workerData);
    if (cmd === "focus") return focusSessionWindow(ax, workerData);
    if (cmd === "deliver") return deliverMessage(ax, workerData);
    return { status: "error", error: `Unknown worker command: ${cmd}` };
  } catch (err) {
    return { status: "error", error: err?.message || "Accessibility worker failed." };
  } finally {
    ax.cleanup();
  }
}

if (workerData?.command === "computer-use") {
  const { initComputerNative } = require("../computer-use/native-macos");
  const bridge = createAxRuntime({ persistent: true });
  const native = initComputerNative({
    ...bridge,
    bridge,
    assertRunning() {
      if (isCancelled()) throw new Error("Desktop operation stopped.");
    },
    pause: sleepSync,
  });
  bridge.drainPool(bridge.initialPool);
  parentPort.on("message", ({ command, args, cancelBuffer, close }) => {
    if (close) {
      native.dispose();
      bridge.cleanup();
      parentPort.close();
      return;
    }
    cancelFlag = new Int32Array(cancelBuffer);
    const pool = bridge.openPool();
    try {
      parentPort.postMessage(native.run(command, args));
    } catch (error) {
      parentPort.postMessage({ status: isCancelled() ? "cancelled" : "error", error: error.message });
    } finally {
      bridge.drainPool(pool);
    }
  });
} else {
  parentPort.postMessage(run());
}
