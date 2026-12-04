"use strict";

const { randomUUID } = require("node:crypto");
const koffi = require("koffi");
const { createNewDocument } = require("./task-native-macos");
const { createAxWalk } = require("./ax-walk-macos");

const MAX_WINDOWS = 40;
const MAX_NODES = 65;
const MAX_DEPTH = 28;
const MAX_VISITED = 600;
const FRESH_MS = 60_000;
const EDITABLE = new Set(["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXTextEntryArea"]);
const PRESSABLE = new Set(["AXButton", "AXCheckBox", "AXRadioButton", "AXLink", "AXMenuButton", "AXPopUpButton", "AXDisclosureTriangle", "AXTab", "AXRow", "AXCell"]);
const KEY_CODES = Object.freeze({
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11,
  q: 12, w: 13, e: 14, r: 15, y: 16, t: 17, "1": 18, "2": 19, "3": 20, "4": 21,
  "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29, o: 31, u: 32,
  i: 34, p: 35, enter: 36, l: 37, j: 38, k: 40, n: 45, m: 46,
  tab: 48, space: 49, backspace: 51, escape: 53, home: 115, pageup: 116,
  delete: 117, end: 119, pagedown: 121, left: 123, right: 124, down: 125, up: 126,
});
const MODIFIERS = Object.freeze({ shift: 1 << 17, control: 1 << 18, option: 1 << 19, command: 1 << 20 });

function error(message) {
  return { status: "error", error: message };
}

function sameBounds(a, b, tolerance = 0) {
  return Boolean(a && b && ["x", "y", "width", "height"].every((key) => Math.abs(a[key] - b[key]) <= tolerance));
}

function contains(bounds, { x, y }) {
  return x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height;
}

function initComputerNative({ foundation, appServices, objc, CGPoint, bridge, assertRunning, pause }) {
  const { cfStr, release, retain, getAttr, getBool, getFrame, getText, getFrontmostApp, setAttr, performAction, cfTrue } = bridge;
  const windowsInfo = appServices.func("CGWindowListCopyWindowInfo", "void *", ["uint32_t", "uint32_t"]);
  const dictionaryGet = foundation.func("void *CFDictionaryGetValue(void *, void *)");
  const arrayType = foundation.func("unsigned long CFArrayGetTypeID()")();
  const count = foundation.func("long CFArrayGetCount(void *)");
  const itemAt = foundation.func("void *CFArrayGetValueAtIndex(void *, long)");
  const getNumber = foundation.func("bool CFNumberGetValue(void *, int, _Out_ double *)");
  const getCString = foundation.func("bool CFStringGetCString(void *, void *, long, uint32_t)");
  const getLength = foundation.func("long CFStringGetLength(void *)");
  const getType = foundation.func("unsigned long CFGetTypeID(void *)");
  const stringType = foundation.func("unsigned long CFStringGetTypeID()")();
  const equal = foundation.func("bool CFEqual(void *, void *)");
  const createString = foundation.func("void *CFStringCreateWithCharacters(void *, const uint16_t *, long)");
  const copyValues = appServices.func("int AXUIElementCopyAttributeValues(void *, void *, long, long, _Out_ void **)");
  const countValues = appServices.func("int AXUIElementGetAttributeValueCount(void *, void *, _Out_ long *)");
  const isSettable = appServices.func("int AXUIElementIsAttributeSettable(void *, void *, _Out_ bool *)");
  const systemElement = appServices.func("void *AXUIElementCreateSystemWide()");
  const copyAt = appServices.func("int AXUIElementCopyElementAtPosition(void *, float, float, _Out_ void **)");
  const setTimeout = appServices.func("int AXUIElementSetMessagingTimeout(void *, float)");
  let axWindowNumber;
  try { axWindowNumber = appServices.func("int _AXUIElementGetWindow(void *, _Out_ uint32_t *)"); } catch {}
  const getPid = appServices.func("int AXUIElementGetPid(void *, _Out_ int *)");
  const getClass = objc.func("void *objc_getClass(const char *)");
  const selector = objc.func("void *sel_registerName(const char *)");
  const msg = objc.func("void *objc_msgSend(void *, void *)");
  const msgIndex = objc.func("void *objc_msgSend(void *, void *, unsigned long)");
  const msgInt = objc.func("int objc_msgSend(void *, void *)");
  const msgUInt = objc.func("unsigned long objc_msgSend(void *, void *)");
  const msgBoolArg = objc.func("void *objc_msgSend(void *, void *, bool)");
  const msgByPid = objc.func("void *objc_msgSend(void *, void *, int)");
  const cgEvent = appServices.func("void *CGEventCreate(void *)");
  // Register anonymous struct types to avoid duplicate names in the shared bridge.
  const location = appServices.func("CGEventGetLocation", CGPoint, ["void *"]);
  const setEventLocation = appServices.func("CGEventSetLocation", "void", ["void *", CGPoint]);
  const cgScroll = appServices.func("void *CGEventCreateScrollWheelEvent2(void *, uint32_t, uint32_t, int32_t, int32_t, int32_t)");
  const cgKey = appServices.func("void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)");
  const cgFlags = appServices.func("void CGEventSetFlags(void *, uint64_t)");
  const cgUnicode = appServices.func("void CGEventKeyboardSetUnicodeString(void *, unsigned long, const uint16_t *)");
  const cgPost = appServices.func("void CGEventPost(uint32_t, void *)");
  const sinceEvent = appServices.func("double CGEventSourceSecondsSinceLastEventType(int32_t, uint32_t)");

  function using(ref, fn) {
    if (!ref) return null;
    try { return fn(ref); } finally { release(ref); }
  }

  function readCFString(ref, limit = 4096) {
    if (!ref || getType(ref) !== stringType || getLength(ref) > limit) return null;
    const buffer = Buffer.alloc(4 * limit + 1);
    if (!getCString(ref, buffer, buffer.length, 0x08000100)) return null;
    return buffer.subarray(0, buffer.indexOf(0)).toString("utf8");
  }

  function runningApp(inst) {
    if (!inst) return null;
    return {
      pid: msgInt(inst, selector("processIdentifier")),
      bundleId: readCFString(msg(inst, selector("bundleIdentifier")), 240) || "",
      name: readCFString(msg(inst, selector("localizedName")), 180) || "",
      regular: msgInt(inst, selector("activationPolicy")) === 0,
    };
  }

  const getInstance = (pid) => msgByPid(getClass("NSRunningApplication"), selector("runningApplicationWithProcessIdentifier:"), pid);
  function listApps() {
    const ws = msg(getClass("NSWorkspace"), selector("sharedWorkspace"));
    const list = msg(ws, selector("runningApplications"));
    const activePid = getFrontmostApp()?.pid;
    const apps = [];
    for (let index = 0, n = Number(msgUInt(list, selector("count"))); index < n && apps.length < MAX_WINDOWS; index++) {
      const app = runningApp(msgIndex(list, selector("objectAtIndex:"), index));
      if (app?.bundleId && app.regular) {
        const { pid, bundleId, name } = app;
        apps.push({ pid, bundleId, name, active: pid === activePid });
      }
    }
    return { status: "ok", apps };
  }

  function dictionaryNumber(dict, key) {
    const ref = dictionaryGet(dict, cfStr(key));
    const out = [0];
    return ref && getNumber(ref, 13, out) ? out[0] : null; // kCFNumberDoubleType
  }

  function windowBounds(dict) {
    const frame = dictionaryGet(dict, cfStr("kCGWindowBounds"));
    if (!frame) return null;
    const bounds = Object.fromEntries([["x", "X"], ["y", "Y"], ["width", "Width"], ["height", "Height"]]
      .map(([key, field]) => [key, dictionaryNumber(frame, field)]));
    return Object.values(bounds).every(Number.isFinite) ? bounds : null;
  }

  function frontWindowAt(point) {
    return using(windowsInfo(1 | 16, 0), (list) => {
      for (let index = 0; index < count(list); index++) {
        const dict = itemAt(list, index);
        if (dictionaryNumber(dict, "kCGWindowAlpha") === 0) continue;
        const bounds = windowBounds(dict);
        if (bounds && contains(bounds, point)) return dictionaryNumber(dict, "kCGWindowNumber");
      }
      return null;
    });
  }

  function listWindows(bundleId, includeHidden = false) {
    return using(windowsInfo((includeHidden ? 0 : 1) | 16, 0), (list) => { // Exclude desktop elements
      const windows = [];
      for (let index = 0; index < count(list) && windows.length < MAX_WINDOWS; index++) {
        const dict = itemAt(list, index);
        if (dictionaryNumber(dict, "kCGWindowLayer") !== 0 || (!includeHidden && dictionaryNumber(dict, "kCGWindowAlpha") === 0)) continue;
        const pid = dictionaryNumber(dict, "kCGWindowOwnerPID");
        const windowId = dictionaryNumber(dict, "kCGWindowNumber");
        const app = pid && runningApp(getInstance(pid));
        if (!app?.bundleId || (bundleId && app.bundleId !== bundleId) || !windowId) continue;
        const bounds = windowBounds(dict);
        if (!bounds || bounds.width < 20 || bounds.height < 20) continue;
        const title = readCFString(dictionaryGet(dict, cfStr("kCGWindowName")), 160) || "";
        windows.push({ windowId, pid, bundleId: app.bundleId, app: app.name, title, bounds });
      }
      return windows;
    }) ?? [];
  }

  function children(element, cap) {
    const out = [0];
    if (countValues(element, cfStr("AXChildren"), out) !== 0 || !out[0]) return null;
    const values = [null];
    return copyValues(element, cfStr("AXChildren"), 0, Math.min(cap, Number(out[0])), values) === 0 ? values[0] : null;
  }

  function statusOf(element) {
    const role = getText(element, "AXRole");
    const subrole = getText(element, "AXSubrole");
    const secure = /secure|password/i.test(role + " " + subrole);
    const title = (getText(element, "AXTitle") || getText(element, "AXDescription")
      || (role === "AXStaticText" ? getText(element, "AXValue") : "")).slice(0, 100);
    return {
      role, subrole, title, secure,
      enabled: getBool(element, "AXEnabled"),
      focused: getBool(element, "AXFocused"),
      selected: getBool(element, "AXSelected"),
      expanded: getBool(element, "AXExpanded"),
    };
  }

  function settable(el, attr) {
    const allowed = [false];
    return isSettable(el, cfStr(attr), allowed) === 0 && allowed[0];
  }

  function windowNumber(element) {
    const id = [0];
    return axWindowNumber?.(element, id) === 0 ? id[0] : null;
  }

  const walk = createAxWalk({
    children: (el, cap) => using(children(el, cap), (list) => Array.from({ length: Number(count(list)) }, (_, i) => retain(itemAt(list, i)))) || [],
    arrayItems: (list, cap) => getType(list) === arrayType
      ? Array.from({ length: Math.min(Number(count(list)), cap) }, (_, i) => itemAt(list, i)) : [],
    getAttr, getText, getBool, equal, retain, release, pause, check: assertRunning,
    setTrue: (el, attr) => setAttr(el, cfStr(attr), cfTrue),
  });

  function windowAnchor(window, axApp) {
    const roots = walk.topLevel(axApp);
    try {
      const candidates = roots.filter((el) => ["AXWindow", "AXSheet", "AXDialog"].includes(getText(el, "AXRole")));
      const exact = candidates.filter((el) => windowNumber(el) === window.windowId);
      if (exact.length === 1) return retain(exact[0]);
      const byFrame = candidates.filter((el) => !windowNumber(el)
        && sameBounds(getFrame(el), window.bounds, 2) && (!window.title || getText(el, "AXTitle") === window.title.trim()));
      return byFrame.length === 1 ? retain(byFrame[0]) : null;
    } finally { roots.forEach(release); }
  }

  function cursor() {
    return using(cgEvent(null), location);
  }

  function hit(point, window) {
    return using(systemElement(), (system) => {
      setTimeout(system, 0.22);
      const out = [null];
      if (copyAt(system, point.x, point.y, out) !== 0 || !out[0]) return null;
      const element = out[0];
      const pid = [0];
      if (getPid(element, pid) === 0 && pid[0] === window.pid) return element;
      release(element);
      return null;
    });
  }

  function belongs(element, anchor) {
    return equal(element, anchor) || using(getAttr(element, "AXWindow"), (win) => equal(win, anchor));
  }

  function readValue(el) {
    return using(getAttr(el, "AXValue"), readCFString);
  }

  function stateValue(el, state) {
    if (state.secure) return null;
    return readValue(el) ?? getBool(el, "AXValue");
  }

  function collectTree(anchor, { query, role, settings = [], privateContent = false }) {
    const entries = [];
    const until = Date.now() + 3400;
    const labelQuery = query?.toLocaleLowerCase();
    let visited = 0;
    let truncated = false;
    function visit(el, indices, parentId, inWeb = false) {
      assertRunning();
      if (indices.length > MAX_DEPTH) { truncated = true; return; }
      if (entries.length >= MAX_NODES || visited++ >= MAX_VISITED || Date.now() >= until) {
        truncated = true;
        return;
      }
      const state = statusOf(el);
      if (state.secure) return;
      const web = inWeb || state.role === "AXWebArea";
      let publicLabel = "";
      if (!privateContent && !web) {
        if (settings.length && settings.includes(state.title.toLowerCase())) publicLabel = state.title;
        else if (!settings.length && (PRESSABLE.has(state.role) || state.role === "AXMenuItem") && state.role !== "AXRow" && state.role !== "AXCell") publicLabel = state.title;
        else if (!settings.length && state.role === "AXStaticText" && /^[\u200e\u200f\s−+.,%\d-]{1,36}$/.test(state.title) && /\d/.test(state.title)) publicLabel = state.title;
      }
      let ancestor = parentId;
      const useful = EDITABLE.has(state.role) || PRESSABLE.has(state.role) || Boolean(publicLabel)
        || ["AXWebArea", "AXDialog", "AXSheet", "AXScrollArea"].includes(state.role);
      if (useful && (!role || state.role === role) && (!labelQuery || publicLabel.toLocaleLowerCase().includes(labelQuery))) {
        const id = randomUUID();
        entries.push({ el: retain(el), indices, id, parentId, state, publicLabel });
        ancestor = id;
      }
      using(children(el, 60), (list) => {
        const n = count(list);
        for (let i = 0; i < n && visited < MAX_VISITED && entries.length < MAX_NODES && Date.now() < until; i++) {
          visit(itemAt(list, i), [...indices, i], ancestor, web);
        }
        if (n === 60 || visited >= MAX_VISITED || entries.length >= MAX_NODES || Date.now() >= until) truncated = true;
      });
    }

    try {
      visit(anchor, [], null);
      return { entries, truncated };
    } catch (err) {
      for (const { el } of entries) release(el);
      throw err;
    }
  }

  function atPath(anchor, indices) {
    let el = retain(anchor);
    for (const i of indices) {
      const next = using(children(el, i + 1), (list) => i < count(list) ? retain(itemAt(list, i)) : null);
      release(el);
      if (!next) return null;
      el = next;
    }
    return el;
  }

  function raise(window, axApp, anchor) {
    assertRunning();
    const origin = getFrontmostApp()?.pid;
    if (origin !== window.pid) {
      const running = bridge.findRunningApp(window.bundleId);
      if (running?.pid !== window.pid) return false;
      bridge.activateRunningApp(running, window.bundleId, axApp);
    }
    assertRunning();
    if (getBool(anchor, "AXMinimized") === true) setAttr(anchor, cfStr("AXMinimized"), msgBoolArg(getClass("NSNumber"), selector("numberWithBool:"), false));
    performAction(anchor, cfStr("AXRaise"));
    for (let i = 0; i < 10; i++) {
      assertRunning();
      const focus = getFrontmostApp()?.pid;
      if (focus !== origin && focus !== window.pid) return false;
      if (focus === window.pid && using(getAttr(axApp, "AXFocusedWindow"), (el) => equal(el, anchor))) return true;
      pause(35);
    }
    return false;
  }

  function sendPair(down, up, guard, configure = () => {}) {
    try {
      if (!down || !up) throw new Error("macOS could not create input events.");
      configure(down);
      configure(up);
      guard();
      cgPost(0, down);
      // Release a pressed mouse button/key even if cancellation arrives here.
      cgPost(0, up);
    } finally {
      if (down) release(down);
      if (up) release(up);
    }
  }

  function post(event, guard) {
    if (!event) throw new Error("macOS could not create an input event.");
    using(event, (ref) => { guard(); cgPost(0, ref); });
  }

  const observedWindows = new Map();
  const trees = new Map();
  let prepared;

  function forgetTree(id) {
    const tree = trees.get(id);
    if (!tree) return;
    release(tree.anchor);
    for (const { el } of tree.entries) release(el);
    trees.delete(id);
  }

  function clearPrepared() {
    if (!prepared) return;
    for (const el of prepared.hits || []) if (el) release(el);
    if (prepared.focused) release(prepared.focused);
    prepared = null;
  }

  function currentWindow(id, requireStableBounds = false) {
    const observed = observedWindows.get(id);
    if (!observed || Date.now() - observed.at > FRESH_MS) return null;
    return listWindows(observed.bundleId, true).find((win) => win.windowId === id && win.pid === observed.pid
      && (!requireStableBounds || (win.title === observed.title && sameBounds(win.bounds, observed.bounds)))) || null;
  }

  function guardedWindow(window, fn, { allowMissingAnchor = false } = {}) {
    if (!bridge.isTrusted()) return error("Accessibility permission is required.");
    return using(bridge.createApp(window.pid), (app) => {
      setTimeout(app, 0.2);
      const anchor = windowAnchor(window, app);
      if (!anchor && !allowMissingAnchor) return error("The target Accessibility window could not be uniquely verified.");
      try { return fn(app, anchor); } finally { if (anchor) release(anchor); }
    }) || error("The target application is no longer available.");
  }

  function inspect(window, args) {
    return guardedWindow(window, (app, anchor) => {
      if (args.privateContent) return { status: "not_executed", error: "Private application contents are outside basic Computer Use." };
      if (using(getAttr(app, "AXManualAccessibility"), () => true)) {
        walk.ensureWebContent(app, anchor, { stamp: window.pid + ":" + window.windowId, chromium: true });
      }
      forgetTree(window.windowId);
      if (trees.size >= 4) forgetTree(trees.keys().next().value);
      const { entries, truncated } = collectTree(anchor, args);
      trees.set(window.windowId, { anchor: retain(anchor), entries, at: Date.now() });
      return {
        status: "ok", windowId: window.windowId, truncated,
        elements: entries.map(({ id, parentId, state, publicLabel }) => ({
          id, ...(parentId ? { parent: parentId } : {}), role: state.role,
          ...(publicLabel ? { label: publicLabel } : {}),
          ...(EDITABLE.has(state.role) ? { editable: true } : {}),
          ...(state.secure ? { secure: true } : {}),
          ...(state.enabled === false ? { enabled: false } : {}),
          ...(state.selected !== null ? { selected: state.selected } : {}),
          ...(state.expanded !== null ? { expanded: state.expanded } : {}),
          ...(state.focused ? { focused: true } : {}),
        })),
      };
    });
  }

  function withElement(window, anchor, id, fn) {
    const tree = trees.get(window.windowId);
    const entry = tree?.entries.find((candidate) => candidate.id === id);
    if (!entry || Date.now() - tree.at > FRESH_MS || !equal(tree.anchor, anchor)) return error("Element expired. Inspect the target window again.");
    return using(atPath(anchor, entry.indices), (el) => {
      const state = statusOf(el);
      if (!equal(el, entry.el) || state.role !== entry.state.role || state.subrole !== entry.state.subrole
          || state.title !== entry.state.title || state.secure || state.enabled === false) {
        return error("The target control changed or is unavailable. Inspect it again.");
      }
      return fn(el, state);
    }) || error("The target control is no longer present.");
  }

  function pointsOf(args) {
    if (args.x === undefined) return [];
    return [{ x: args.x, y: args.y }];
  }

  function prepare(window, command, args) {
    clearPrepared();
    return guardedWindow(window, (app, anchor) => {
      let control = "";
      let role;
      if (args.elementId) {
        const result = withElement(window, anchor, args.elementId, (_el, state) => {
          control = state.title || state.role;
          role = state.role;
          return { status: "ok" };
        });
        if (result.status !== "ok") return result;
      }
      const hits = [];
      let focused;
      try {
        for (const point of pointsOf(args)) {
          if (!contains(window.bounds, point)) return error("The input target is outside the observed window.");
          const el = hit(point, window);
          // An obscured target must first be brought forward by an explicit focus action.
          if (!el || !anchor) {
            if (el) release(el);
            if (getFrontmostApp()?.pid !== window.pid || frontWindowAt(point) !== window.windowId) {
              return error("The target point is obscured. Focus the window and observe it again.");
            }
            hits.push(null);
            continue;
          }
          hits.push(el);
          if (!belongs(el, anchor)) return error("The point is over a different window.");
          const state = statusOf(el);
          if (state.secure) return error("This is a secure input control.");
          if (!control) control = state.title || state.role;
        }
        if (command === "type_text" || (command === "press_keys" && args.key === "a")) {
          focused = getAttr(app, "AXFocusedUIElement");
          if (!focused || !belongs(focused, anchor)) return error("Focus a control in the target window first.");
          const state = statusOf(focused);
          if (state.secure || !EDITABLE.has(state.role)) {
            return error("The target is not an available non-secure text control.");
          }
          control = state.title || state.role;
        }
        prepared = {
          command, args: JSON.stringify(args), hits, focused, at: Date.now(), origin: getFrontmostApp()?.pid,
          valueBefore: command === "type_text" ? readValue(focused) : undefined,
        };
        return { status: "ok", target: { control, role } };
      } finally {
        if (!prepared) {
          for (const el of hits) if (el) release(el);
          if (focused) release(focused);
        }
      }
    }, { allowMissingAnchor: command === "computer_mouse" });
  }

  function stateFingerprint(state, value) {
    return JSON.stringify([state.focused, state.selected, state.expanded, value]);
  }

  function nearbyState(el) {
    return using(getAttr(el, "AXParent"), (parent) => using(children(parent, 12), (list) => {
      const visible = [];
      for (let i = 0; i < count(list); i++) {
        const node = itemAt(list, i);
        const role = getText(node, "AXRole");
        if (role === "AXStaticText") {
          visible.push(getText(node, "AXValue") || getText(node, "AXTitle"));
        }
      }
      return JSON.stringify(visible);
    }));
  }

  function verify(check, generic) {
    for (let i = 0; i < 9; i++) {
      assertRunning();
      const evidence = check();
      if (evidence) return { status: "ok", verification: evidence };
      pause(35);
    }
    return { status: "unverified", error: generic };
  }

  function elementAction(window, app, anchor, args) {
    return withElement(window, anchor, args.elementId, (el, state) => {
      assertRunning();
      if (args.operation === "set_text") {
        if (!EDITABLE.has(state.role) || !settable(el, "AXValue")) return error("The exact Accessibility control is not writable.");
        const before = readValue(el);
        if (before === null || (before !== "" && !args.replace)) return error("The editor is not empty. Request replacement explicitly.");
        const text = createString(null, Buffer.from(args.text, "utf16le"), args.text.length);
        if (using(text, (value) => setAttr(el, cfStr("AXValue"), value)) !== 0) return error("macOS did not confirm writing to the editor.");
        return verify(() => readValue(el) === args.text && "exact-text", "Text was written and exact readback could not be verified.");
      }
      if (!PRESSABLE.has(state.role)) return error("This is not a supported Accessibility control.");
      const before = stateFingerprint(state, stateValue(el, state));
      const nearby = nearbyState(el);
      const beforeWindow = getAttr(app, "AXFocusedWindow");
      try {
        assertRunning();
        let result = performAction(el, cfStr("AXPress"));
        if (result === -25206 && ["AXRow", "AXCell"].includes(state.role) && settable(el, "AXSelected")) {
          assertRunning();
          result = setAttr(el, cfStr("AXSelected"), cfTrue);
        }
        if (result !== 0) return error("macOS did not confirm the exact Accessibility action.");
        return verify(() => {
          const after = statusOf(el);
          if (after.role && stateFingerprint(after, stateValue(el, after)) !== before) return "control-state-changed";
          if (nearby && nearbyState(el) !== nearby) return "visible-label-changed";
          return using(getAttr(app, "AXFocusedWindow"), (current) => beforeWindow && !equal(current, beforeWindow)) && "window-changed";
        }, "The control was pressed and its effect could not be verified.");
      } finally { if (beforeWindow) release(beforeWindow); }
    });
  }

  function runInput(window, app, anchor, args, command, permit) {
    const points = pointsOf(args);
    const guard = () => {
      assertRunning();
      if (getFrontmostApp()?.pid !== window.pid) throw new Error("Desktop input stopped because the active app changed.");
    };
    function matchesPoint(point, expected) {
      if (!expected || !anchor) return frontWindowAt(point) === window.windowId;
      return using(hit(point, window), (el) => equal(el, expected) && belongs(el, anchor));
    }
    for (let i = 0; i < points.length; i++) {
      if (!matchesPoint(points[i], permit.hits[i])) {
        return error("The control under the point changed. Observe it again.");
      }
    }
    const userMoved = () => sinceEvent(1, 5) < 0.05; // HID pointer movement
    const cursorBefore = cursor();
    if (points.length && userMoved()) return { status: "cancelled", error: "Desktop input stopped while the pointer was moving." };
    const guardBeforeInput = () => {
      guard();
      const now = cursor();
      if (points.length && now && cursorBefore && Math.hypot(now.x - cursorBefore.x, now.y - cursorBefore.y) > 3) {
        throw new Error("Desktop input stopped because the pointer moved.");
      }
    };

    if (command === "type_text" || command === "press_keys") {
      function focusMatches() {
        if (!permit.focused) return using(getAttr(app, "AXFocusedWindow"), (el) => equal(el, anchor));
        return using(getAttr(app, "AXFocusedUIElement"), (el) => equal(el, permit.focused) && belongs(el, anchor)
          && !statusOf(el).secure);
      }
      const keyGuard = () => {
        guard();
        if (!focusMatches()) throw new Error("Keyboard input stopped because focus changed.");
      };
      if (command === "type_text" && (permit.valueBefore !== "" || readValue(permit.focused) !== "")) {
        return error("The target text changed before typing.");
      }
      if (command === "press_keys") {
        const flags = (args.modifiers || []).reduce((mask, name) => mask | MODIFIERS[name], 0);
        sendPair(cgKey(null, KEY_CODES[args.key], true), cgKey(null, KEY_CODES[args.key], false), keyGuard, (ref) => cgFlags(ref, flags));
      } else {
        // Unicode keyboard events have a small per-event UTF-16 capacity.
        const parts = Array.from(args.text);
        for (let i = 0; i < parts.length; i += 8) {
          const part = parts.slice(i, i + 8).join("");
          const bytes = Buffer.from(part, "utf16le");
          sendPair(cgKey(null, 0, true), cgKey(null, 0, false), keyGuard, (ref) => cgUnicode(ref, part.length, bytes));
        }
        return verify(() => {
          const value = readValue(permit.focused);
          return focusMatches() && value === args.text && "focused-text-changed";
        }, "Text events were sent, but the inserted text could not be verified.");
      }
      return verify(() => {
        if (args.key === "m") return getBool(anchor, "AXMinimized") === true && "window-minimized";
        if (args.key === "a") return using(getAttr(permit.focused, "AXSelectedText"), (selected) => {
          const value = readValue(permit.focused);
          return value?.length && readCFString(selected) === value && "all-text-selected";
        });
        return !using(getAttr(app, "AXFocusedWindow"), (win) => equal(win, anchor)) && "window-changed";
      }, "The shortcut was issued and its effect could not be verified.");
    }

    if (command !== "computer_mouse" || args.operation !== "scroll") return error("Unsupported input operation.");
    const point = points[0];
    const before = using(hit(point, window), (el) => nearbyState(el));
    const event = cgScroll(null, 0, 2, args.deltaY, args.deltaX || 0, 0);
    using(event, (ref) => {
      guardBeforeInput();
      if (!matchesPoint(point, permit.hits[0])) throw new Error("The scroll target changed.");
      setEventLocation(ref, point);
      cgPost(0, ref);
    });
    return verify(() => before && using(hit(point, window), (el) => nearbyState(el) !== before) && "visible-content-changed",
      "A scroll event was issued and movement could not be verified.");
  }

  const newDocument = createNewDocument({
    bridge, walk, using, equal, children, count, itemAt,
    messagingTimeout: setTimeout, windowNumber, check: assertRunning, pause,
  });

  function run(command, args) {
    assertRunning();
    if (command === "new_document") {
      if (!bridge.isTrusted()) return error("Accessibility permission is required.");
      const result = newDocument(args);
      if (result.status !== "ok") return result;
      for (let attempt = 0; attempt < 10; attempt++) {
        assertRunning();
        const window = listWindows(args.bundleId, true).find((item) => item.windowId === result.windowId && item.pid === result.pid);
        if (window) {
          observedWindows.set(window.windowId, { ...window, at: Date.now() });
          const { title, ...identity } = window;
          return { ...result, window: identity };
        }
        pause(45);
      }
      return result;
    }
    if (command === "get_active_app") return { status: "ok", active: getFrontmostApp() };
    if (command === "get_running_apps") return listApps();
    if (command === "get_windows") {
      const windows = listWindows(args.bundleId, Boolean(args.bundleId));
      for (const win of windows) observedWindows.set(win.windowId, { ...win, at: Date.now() });
      for (const [id, win] of observedWindows) if (Date.now() - win.at > FRESH_MS) observedWindows.delete(id);
      return { status: "ok", windows: windows.map(({ title, ...win }) => args.includeTitles ? { ...win, title } : win) };
    }
    if (command === "verify_application") {
      let pid;
      const result = verify(() => {
        pid = bridge.findRunningApp(args.bundleId)?.pid;
        return pid && (!args.pid || args.pid === pid) && "application-running";
      }, "Launch was requested, and the authorized application process could not be verified.");
      return result.status === "ok" ? { ...result, pid } : result;
    }
    const window = currentWindow(args.windowId, command === "capture_target" || command === "computer_mouse" || args.command === "computer_mouse");
    if (!window) return error("Window changed or expired. Get a fresh window list.");
    if (command === "capture_target") return { status: "ok", bounds: window.bounds };
    if (command === "inspect_ui") return inspect(window, args);
    if (command === "prepare_action") return prepare(window, args.command, args.actionArgs);
    return guardedWindow(window, (app, anchor) => {
      const permit = prepared;
      if (window.pid === process.pid) return error("Character OS controls require direct user input.");
      if (!permit || permit.command !== command || permit.args !== JSON.stringify(args) || Date.now() - permit.at > FRESH_MS) {
        clearPrepared();
        return error("Desktop approval expired. Observe the target again.");
      }
      const bringForward = () => {
        const current = getFrontmostApp()?.pid;
        if (!current || (current !== window.pid && current !== process.pid
          && (command !== "focus_window" || current !== permit.origin))) return false;
        return anchor ? raise(window, app, anchor) : current === window.pid;
      };
      try {
        if (command === "focus_window") return bringForward()
          ? { status: "ok", verification: "frontmost-window" } : error("The exact window did not come to the foreground.");
        if (command === "ui_element") return elementAction(window, app, anchor, args);
        if (!bringForward()) return error("Desktop input stopped because the target lost focus.");
        return runInput(window, app, anchor, args, command, permit);
      } finally {
        clearPrepared();
      }
    }, { allowMissingAnchor: command === "computer_mouse" });
  }

  function dispose() {
    clearPrepared();
    for (const id of trees.keys()) forgetTree(id);
  }

  return { run, dispose };
}

module.exports = { initComputerNative, KEY_CODES, MODIFIERS };
