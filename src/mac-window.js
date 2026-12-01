// src/mac-window.js - macOS-only NSWindow tweaks that Electron does not expose.

const isMac = process.platform === "darwin";

// Values from AppKit's NSWindowCollectionBehavior enum.
const NSWindowCollectionBehaviorCanJoinAllSpaces = 1 << 0;
const NSWindowCollectionBehaviorMoveToActiveSpace = 1 << 1;
const NSWindowCollectionBehaviorManaged = 1 << 2;
const NSWindowCollectionBehaviorTransient = 1 << 3;
const NSWindowCollectionBehaviorStationary = 1 << 4;
const NSWindowCollectionBehaviorParticipatesInCycle = 1 << 5;
const NSWindowCollectionBehaviorIgnoresCycle = 1 << 6;
const NSWindowCollectionBehaviorFullScreenPrimary = 1 << 7;
const NSWindowCollectionBehaviorFullScreenAuxiliary = 1 << 8;
const NSWindowCollectionBehaviorFullScreenNone = 1 << 9;
const NSWindowCollectionBehaviorFullScreenAllowsTiling = 1 << 11;
const NSWindowCollectionBehaviorFullScreenDisallowsTiling = 1 << 12;
const NSWindowCollectionBehaviorPrimary = 1 << 16;
const NSWindowCollectionBehaviorAuxiliary = 1 << 17;
const NSWindowCollectionBehaviorCanJoinAllApplications = 1 << 18;
const NSWindowAnimationBehaviorNone = 2;
const NSNormalWindowLevel = 0;
const NSFloatingWindowLevel = 3;
const MAC_IME_CANDIDATE_LEVEL = 20;
const CGAssistiveTechHighWindowLevel = 1500;
const CGSSpaceTypeUser = 0;
const CGSSpaceTypeFullscreen = 4;

let objc = null;
let selWindow = null;
let selCollectionBehavior = null;
let selSetCollectionBehavior = null;
let selSetAnimationBehavior = null;
let selSetCanHide = null;
let selSetHidesOnDeactivate = null;
let selSetMovable = null;
let selSetIgnoresMouseEvents = null;
let selIgnoresMouseEvents = null;
let selIsVisible = null;
let selFirstResponder = null;
let selCurrentInputContext = null;
let selTextInputClient = null;
let selIsOnActiveSpace = null;
let selWindows = null;
let selCount = null;
let selObjectAtIndex = null;
let selIsKindOfClass = null;
let selParentWindow = null;
let selNumberWithUnsignedLongLong = null;
let selLevel = null;
let selSetLevel = null;
let selIsKeyWindow = null;
let selSharedApplication = null;
let selIsActive = null;
let selWindowNumber = null;
let selNumberWithInt = null;
let selArrayWithObject = null;
let selSharedWorkspace = null;
let selFrontmostApplication = null;
let selProcessIdentifier = null;
let selBundleIdentifier = null;
let selUTF8String = null;
let warnedApplyFailure = false;
let warnedSkyLightFailure = false;
let skyLight = null;
let skyLightSpaceQueryApi = undefined;
let addWindowsToSpaces = undefined;

function initObjc() {
  if (objc) return objc;

  const koffi = require("koffi");
  try { koffi.load("/System/Library/Frameworks/AppKit.framework/AppKit"); } catch {}
  const libobjc = koffi.load("/usr/lib/libobjc.A.dylib");
  const objc_getClass = libobjc.func("void *objc_getClass(const char *name)");
  const sel_registerName = libobjc.func("void *sel_registerName(const char *name)");

  objc = {
    getClass: objc_getClass,
    NSApplication: objc_getClass("NSApplication"),
    NSTextInputContext: objc_getClass("NSTextInputContext"),
    NSWorkspace: objc_getClass("NSWorkspace"),
    NSNumber: objc_getClass("NSNumber"),
    NSArray: objc_getClass("NSArray"),
    msgPtr: libobjc.func("objc_msgSend", "void *", ["void *", "void *"]),
    msgBool: libobjc.func("objc_msgSend", "bool", ["void *", "void *"]),
    msgBoolPtr: libobjc.func("objc_msgSend", "bool", ["void *", "void *", "void *"]),
    msgInt: libobjc.func("objc_msgSend", "int", ["void *", "void *"]),
    msgStr: libobjc.func("objc_msgSend", "const char *", ["void *", "void *"]),
    msgULong: libobjc.func("objc_msgSend", "ulong", ["void *", "void *"]),
    msgLong: libobjc.func("objc_msgSend", "long", ["void *", "void *"]),
    msgPtrInt: libobjc.func("objc_msgSend", "void *", ["void *", "void *", "int"]),
    msgPtrPtr: libobjc.func("objc_msgSend", "void *", ["void *", "void *", "void *"]),
    msgPtrUInt64: libobjc.func("objc_msgSend", "void *", ["void *", "void *", "uint64"]),
    msgVoidULong: libobjc.func("objc_msgSend", "void", ["void *", "void *", "ulong"]),
    msgVoidLong: libobjc.func("objc_msgSend", "void", ["void *", "void *", "long"]),
    msgVoidBool: libobjc.func("objc_msgSend", "void", ["void *", "void *", "bool"]),
  };

  selWindow = sel_registerName("window");
  selCollectionBehavior = sel_registerName("collectionBehavior");
  selSetCollectionBehavior = sel_registerName("setCollectionBehavior:");
  selSetAnimationBehavior = sel_registerName("setAnimationBehavior:");
  selSetCanHide = sel_registerName("setCanHide:");
  selSetHidesOnDeactivate = sel_registerName("setHidesOnDeactivate:");
  selSetMovable = sel_registerName("setMovable:");
  selSetIgnoresMouseEvents = sel_registerName("setIgnoresMouseEvents:");
  selIgnoresMouseEvents = sel_registerName("ignoresMouseEvents");
  selIsVisible = sel_registerName("isVisible");
  selFirstResponder = sel_registerName("firstResponder");
  selCurrentInputContext = sel_registerName("currentInputContext");
  selTextInputClient = sel_registerName("client");
  selIsOnActiveSpace = sel_registerName("isOnActiveSpace");
  selWindows = sel_registerName("windows");
  selCount = sel_registerName("count");
  selObjectAtIndex = sel_registerName("objectAtIndex:");
  selIsKindOfClass = sel_registerName("isKindOfClass:");
  selParentWindow = sel_registerName("parentWindow");
  selNumberWithUnsignedLongLong = sel_registerName("numberWithUnsignedLongLong:");
  selLevel = sel_registerName("level");
  selSetLevel = sel_registerName("setLevel:");
  selIsKeyWindow = sel_registerName("isKeyWindow");
  selSharedApplication = sel_registerName("sharedApplication");
  selIsActive = sel_registerName("isActive");
  selWindowNumber = sel_registerName("windowNumber");
  selNumberWithInt = sel_registerName("numberWithInt:");
  selArrayWithObject = sel_registerName("arrayWithObject:");
  selSharedWorkspace = sel_registerName("sharedWorkspace");
  selFrontmostApplication = sel_registerName("frontmostApplication");
  selProcessIdentifier = sel_registerName("processIdentifier");
  selBundleIdentifier = sel_registerName("bundleIdentifier");
  selUTF8String = sel_registerName("UTF8String");
  return objc;
}

function initSkyLightSpaceQueryApi() {
  if (!isMac) return null;
  if (skyLightSpaceQueryApi !== undefined) return skyLightSpaceQueryApi;
  try {
    const koffi = require("koffi");
    const lib = koffi.load("/System/Library/PrivateFrameworks/SkyLight.framework/Versions/A/SkyLight");
    const SLSMainConnectionID = lib.func("SLSMainConnectionID", "int", []);
    const SLSGetActiveSpace = lib.func("SLSGetActiveSpace", "uint64", ["int"]);
    const SLSSpaceGetType = lib.func("SLSSpaceGetType", "int", ["int", "uint64"]);
    skyLightSpaceQueryApi = {
      lib,
      connection: SLSMainConnectionID(),
      SLSGetActiveSpace,
      SLSSpaceGetType,
    };
  } catch {
    skyLightSpaceQueryApi = null;
  }
  return skyLightSpaceQueryApi;
}

function isActiveMacSpaceFullscreen() {
  if (!isMac) return false;
  try {
    const api = initSkyLightSpaceQueryApi();
    if (!api) return false;
    const activeSpace = BigInt(api.SLSGetActiveSpace(api.connection));
    if (!activeSpace) return false;
    return Number(api.SLSSpaceGetType(api.connection, activeSpace)) === CGSSpaceTypeFullscreen;
  } catch {
    return false;
  }
}

function isMacAppActive() {
  if (!isMac) return false;
  try {
    const { NSApplication, msgPtr, msgBool } = initObjc();
    const nsApp = msgPtr(NSApplication, selSharedApplication);
    if (!nsApp) return false;
    return Boolean(msgBool(nsApp, selIsActive));
  } catch {
    return false;
  }
}

function getFrontmostMacApp() {
  if (!isMac) return null;
  try {
    const { NSWorkspace, msgPtr, msgInt, msgStr } = initObjc();
    if (!NSWorkspace) return null;
    const workspace = msgPtr(NSWorkspace, selSharedWorkspace);
    if (!workspace) return null;
    const front = msgPtr(workspace, selFrontmostApplication);
    if (!front) return null;
    const pid = Number(msgInt(front, selProcessIdentifier)) || 0;
    if (pid <= 0) return null;
    const nsBid = msgPtr(front, selBundleIdentifier);
    const bundleId = nsBid ? String(msgStr(nsBid, selUTF8String) || "") : "";
    return { pid, bundleId };
  } catch {
    return null;
  }
}

function getNativeWindowLevel(browserWindow) {
  if (!isMac || !browserWindow || (typeof browserWindow.isDestroyed === "function" && browserWindow.isDestroyed())) {
    return null;
  }
  try {
    if (typeof browserWindow.getNativeWindowHandle !== "function") return null;
    const { msgPtr, msgLong } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return null;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return null;
    return Number(msgLong(nsWindow, selLevel));
  } catch {
    return null;
  }
}

function isNativeKeyWindow(browserWindow) {
  if (!isMac || !browserWindow || (typeof browserWindow.isDestroyed === "function" && browserWindow.isDestroyed())) {
    return false;
  }
  try {
    if (typeof browserWindow.getNativeWindowHandle !== "function") return false;
    const { msgPtr, msgBool } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return false;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return false;
    return Boolean(msgBool(nsWindow, selIsKeyWindow));
  } catch {
    return false;
  }
}

function getMacWindowInteractionState(browserWindow) {
  if (!isMac || !browserWindow || (typeof browserWindow.isDestroyed === "function" && browserWindow.isDestroyed())) {
    return null;
  }
  try {
    if (typeof browserWindow.getNativeWindowHandle !== "function") return null;
    const { NSApplication, msgPtr, msgBool, msgLong } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return null;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return null;
    const nsApp = msgPtr(NSApplication, selSharedApplication);
    return {
      isKeyWindow: Boolean(msgBool(nsWindow, selIsKeyWindow)),
      ignoresMouseEvents: Boolean(msgBool(nsWindow, selIgnoresMouseEvents)),
      windowLevel: Number(msgLong(nsWindow, selLevel)),
      isAppActive: Boolean(nsApp && msgBool(nsApp, selIsActive)),
    };
  } catch {
    return null;
  }
}

// Return false only while AppKit may still be creating the candidate window.
function ensureMacCompanionCandidateSpace(win) {
  if (!isMac || win.isDestroyed() || !win.isFocused() || typeof win.getNativeWindowHandle !== "function") return true;
  try {
    const spaceApi = initSkyLightSpaceQueryApi();
    if (!spaceApi) return true;
    const { connection, SLSGetActiveSpace, SLSSpaceGetType } = spaceApi;
    const activeSpace = BigInt(SLSGetActiveSpace(connection));
    if (!activeSpace) return true;
    const spaceType = SLSSpaceGetType(connection, activeSpace);
    if (spaceType !== CGSSpaceTypeUser && spaceType !== CGSSpaceTypeFullscreen) return true;
    const { NSApplication, NSTextInputContext, NSNumber, NSArray, getClass, msgPtr, msgBool,
      msgLong, msgBoolPtr, msgULong, msgPtrUInt64, msgPtrPtr } = initObjc();
    const view = nativeHandleToPointer(win.getNativeWindowHandle());
    const window = view && msgPtr(view, selWindow);
    if (!window || !msgBool(window, selIsOnActiveSpace)) return true;
    const responder = msgPtr(window, selFirstResponder);
    const context = responder && msgPtr(NSTextInputContext, selCurrentInputContext);
    const client = context && msgPtr(context, selTextInputClient);
    const { address } = require("koffi");
    if (!client || address(client) !== address(responder)) return false;

    // On macOS 26 the system can create this app-owned ViewBridge panel on
    // the desktop even while the composing Chromium window is in fullscreen.
    // Inspect only our app's windows and leave ownership/lifetime with AppKit.
    const candidateClass = getClass("NSPanel.ViewBridge.rendezvous");
    const app = msgPtr(NSApplication, selSharedApplication);
    const windows = app && msgPtr(app, selWindows);
    if (!candidateClass || !windows) return false;
    const count = Number(msgULong(windows, selCount));
    let candidate = null;
    for (let i = 0; i < count; i++) {
      const item = msgPtrUInt64(windows, selObjectAtIndex, i);
      if (!msgBoolPtr(item, selIsKindOfClass, candidateClass) || !msgBool(item, selIsVisible)
        || Number(msgLong(item, selLevel)) !== MAC_IME_CANDIDATE_LEVEL || msgPtr(item, selParentWindow)) continue;
      if (candidate) return false;
      candidate = item;
    }
    if (!candidate) return false;
    if (msgBool(candidate, selIsOnActiveSpace)) return true;
    if (BigInt(SLSGetActiveSpace(connection)) !== activeSpace) return true;

    if (addWindowsToSpaces === undefined) {
      try { addWindowsToSpaces = spaceApi.lib.func("SLSAddWindowsToSpaces", "int", ["int", "void *", "void *"]); }
      catch { addWindowsToSpaces = null; }
    }
    const windowNumber = Number(msgLong(candidate, selWindowNumber));
    if (addWindowsToSpaces && windowNumber > 0) {
      const id = msgPtrUInt64(NSNumber, selNumberWithUnsignedLongLong, activeSpace);
      addWindowsToSpaces(connection, makeNSNumberArray(windowNumber), msgPtrPtr(NSArray, selArrayWithObject, id));
    }
    return true;
  } catch {
    return true;
  }
}

function ensureNormalMacWindowLevel(browserWindow) {
  if (!isMac || !browserWindow || (typeof browserWindow.isDestroyed === "function" && browserWindow.isDestroyed())) {
    return false;
  }
  try {
    if (typeof browserWindow.getNativeWindowHandle !== "function") return false;
    const { msgPtr, msgLong, msgVoidLong } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return false;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return false;
    const level = Number(msgLong(nsWindow, selLevel));
    if (level !== NSNormalWindowLevel) {
      msgVoidLong(nsWindow, selSetLevel, NSNormalWindowLevel);
    }
    return true;
  } catch {
    return false;
  }
}

function initSkyLight() {
  if (skyLight) return skyLight;

  // Technique follows Masko Code's SkyLightOperator approach: create a private
  // system-level Space and move overlay windows into it so Space swipes do not
  // animate or temporarily hide them.
  const koffi = require("koffi");
  const lib = koffi.load("/System/Library/PrivateFrameworks/SkyLight.framework/Versions/A/SkyLight");

  const SLSMainConnectionID = lib.func("SLSMainConnectionID", "int", []);
  const SLSSpaceCreate = lib.func("SLSSpaceCreate", "int", ["int", "int", "int"]);
  const SLSSpaceSetAbsoluteLevel = lib.func("SLSSpaceSetAbsoluteLevel", "int", ["int", "int", "int"]);
  const SLSShowSpaces = lib.func("SLSShowSpaces", "int", ["int", "void *"]);
  const SLSSpaceAddWindowsAndRemoveFromSpaces = lib.func("SLSSpaceAddWindowsAndRemoveFromSpaces", "int", [
    "int",
    "int",
    "void *",
    "int",
  ]);
  const connection = SLSMainConnectionID();
  const space = SLSSpaceCreate(connection, 1, 0);

  skyLight = {
    connection,
    space,
    lib,
    SLSSpaceAddWindowsAndRemoveFromSpaces,
    deDelegateApi: undefined,
  };

  // Same strategy as Masko Code: create an absolute-level system Space that is
  // not part of the user's left/right Space swipe animation.
  SLSSpaceSetAbsoluteLevel(connection, space, 100);
  SLSShowSpaces(connection, makeNSNumberArray(space));

  return skyLight;
}

function resolveSkyLightDeDelegateApi(lib) {
  try {
    return {
      SLSRemoveWindowsFromSpaces: lib.func("SLSRemoveWindowsFromSpaces", "int", ["int", "void *", "void *"]),
      SLSGetActiveSpace: lib.func("SLSGetActiveSpace", "uint64", ["int"]),
    };
  } catch {
    return null;
  }
}

function initSkyLightDeDelegateApi() {
  const api = initSkyLight();
  if (api.deDelegateApi === undefined) {
    // These newer private symbols are optional. Missing de-delegation support
    // must not disable the older stationary-space path entirely.
    api.deDelegateApi = resolveSkyLightDeDelegateApi(api.lib);
  }
  return api.deDelegateApi;
}

function nativeHandleToPointer(handle) {
  if (!handle || handle.length < 8) return null;
  const ptr = handle.readBigUInt64LE(0);
  return ptr === 0n ? null : ptr;
}

function makeNSNumberArray(value) {
  const { NSNumber, NSArray, msgPtrInt, msgPtrPtr } = initObjc();
  const number = msgPtrInt(NSNumber, selNumberWithInt, value);
  return msgPtrPtr(NSArray, selArrayWithObject, number);
}

function delegateWindowToStationarySpace(nsWindow) {
  try {
    const { msgLong } = initObjc();
    const { connection, space, SLSSpaceAddWindowsAndRemoveFromSpaces } = initSkyLight();
    const windowNumber = Number(msgLong(nsWindow, selWindowNumber)) || 0;
    if (!windowNumber) return false;

    SLSSpaceAddWindowsAndRemoveFromSpaces(connection, space, makeNSNumberArray(windowNumber), 7);
    return true;
  } catch (err) {
    if (!warnedSkyLightFailure) {
      console.warn("Clawd: failed to move macOS window into stationary SkyLight space:", err.message);
      warnedSkyLightFailure = true;
    }
    return false;
  }
}

function applyStationaryCollectionBehavior(browserWindow) {
  if (!isMac || !browserWindow || browserWindow.isDestroyed()) return false;

  try {
    const { msgPtr, msgULong, msgVoidULong, msgVoidLong, msgVoidBool } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return false;

    // Electron exposes NSView*. The collection behavior lives on its NSWindow.
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return false;

    const current = Number(msgULong(nsWindow, selCollectionBehavior)) || 0;
    const clearMask =
      NSWindowCollectionBehaviorMoveToActiveSpace |
      NSWindowCollectionBehaviorManaged |
      NSWindowCollectionBehaviorTransient |
      NSWindowCollectionBehaviorParticipatesInCycle |
      NSWindowCollectionBehaviorFullScreenPrimary |
      NSWindowCollectionBehaviorFullScreenNone |
      NSWindowCollectionBehaviorFullScreenAllowsTiling |
      NSWindowCollectionBehaviorPrimary |
      NSWindowCollectionBehaviorAuxiliary |
      NSWindowCollectionBehaviorCanJoinAllApplications;
    const setMask =
      NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorStationary |
      NSWindowCollectionBehaviorFullScreenAuxiliary |
      NSWindowCollectionBehaviorIgnoresCycle |
      NSWindowCollectionBehaviorFullScreenDisallowsTiling;
    const next = (current & ~clearMask) | setMask;

    if (next !== current) {
      msgVoidULong(nsWindow, selSetCollectionBehavior, next);
    }
    msgVoidBool(nsWindow, selSetCanHide, false);
    msgVoidBool(nsWindow, selSetHidesOnDeactivate, false);
    msgVoidBool(nsWindow, selSetMovable, false);
    msgVoidLong(nsWindow, selSetAnimationBehavior, NSWindowAnimationBehaviorNone);
    msgVoidLong(nsWindow, selSetLevel, CGAssistiveTechHighWindowLevel);
    return delegateWindowToStationarySpace(nsWindow);
  } catch (err) {
    if (!warnedApplyFailure) {
      console.warn("Clawd: failed to apply macOS stationary window behavior:", err.message);
      warnedApplyFailure = true;
    }
    return false;
  }
}

function runDeDelegateTransaction({
  activeSpace,
  level,
  addToActiveSpace,
  removeFromPrivateSpace,
  setNativeLevel,
  restoreStationary,
  onFailure,
}) {
  if (!activeSpace) return false;

  try {
    // Give the window a valid user-Space home before removing its only known
    // private-Space membership. Reversing these calls can strand the window
    // off-screen when the active Space cannot be resolved.
    addToActiveSpace();
    removeFromPrivateSpace();
    setNativeLevel(level);
    return true;
  } catch (err) {
    // The add/remove/level sequence is one transaction from the caller's point
    // of view. If any step fails, make the original stationary configuration
    // visible and clickable again as far as the remaining native calls allow.
    try { restoreStationary(); } catch {}
    try { setNativeLevel(CGAssistiveTechHighWindowLevel); } catch {}
    try { if (onFailure) onFailure(err); } catch {}
    return false;
  }
}

// #640 Phase 2 — reverse of applyStationaryCollectionBehavior's space delegation.
// While a text field is focused the editing bubble drops to the normal window
// level (#626), but the pet stays in the private absolute-level-100 space and
// keeps covering — and eating clicks over — that bubble. This pulls the given
// window OUT of the private space so its normal window level applies again and
// it sits BEHIND the bubble. Restore by re-running applyStationaryCollectionBehavior
// (idempotent: re-adds to the private space and restores the assistive-tech level).
//
// Two non-obvious points, both confirmed by real-machine probing:
//  - Adding the window to the active space is NOT enough; it stays a member of
//    the private space (whose absolute level dominates) until it is explicitly
//    removed via SLSRemoveWindowsFromSpaces.
//  - The SkyLight calls return a non-zero status (6619136) even on success, so
//    the return code is deliberately ignored.
function deDelegateWindowFromStationarySpace(browserWindow, level = 0) {
  if (!isMac || !browserWindow || browserWindow.isDestroyed()) return false;
  try {
    const { msgPtr, msgLong, msgVoidLong } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return false;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return false;
    const windowNumber = Number(msgLong(nsWindow, selWindowNumber)) || 0;
    if (!windowNumber) return false;

    const { connection, space, SLSSpaceAddWindowsAndRemoveFromSpaces } = initSkyLight();
    const deDelegateApi = initSkyLightDeDelegateApi();
    if (!deDelegateApi) return false;
    const { SLSRemoveWindowsFromSpaces, SLSGetActiveSpace } = deDelegateApi;

    // Resolve the landing Space before mutating any window membership. If the
    // lookup fails or returns 0, leave the stationary setup untouched so the
    // caller can safely use the visible 18% fade fallback.
    const activeSpace = Number(BigInt(SLSGetActiveSpace(connection))) || 0;
    if (!activeSpace) return false;

    const windows = makeNSNumberArray(windowNumber);
    const privateSpaces = makeNSNumberArray(space);
    return runDeDelegateTransaction({
      activeSpace,
      level,
      addToActiveSpace: () => {
        SLSSpaceAddWindowsAndRemoveFromSpaces(connection, activeSpace, windows, 7);
      },
      removeFromPrivateSpace: () => {
        SLSRemoveWindowsFromSpaces(connection, windows, privateSpaces);
      },
      setNativeLevel: (nextLevel) => {
        msgVoidLong(nsWindow, selSetLevel, nextLevel);
      },
      restoreStationary: () => {
        delegateWindowToStationarySpace(nsWindow);
      },
      onFailure: (err) => {
        if (!warnedSkyLightFailure) {
          console.warn("Clawd: failed to de-delegate window from stationary SkyLight space:", err.message);
          warnedSkyLightFailure = true;
        }
      },
    });
  } catch (err) {
    if (!warnedSkyLightFailure) {
      console.warn("Clawd: failed to de-delegate window from stationary SkyLight space:", err.message);
      warnedSkyLightFailure = true;
    }
    return false;
  }
}

// Configures an ordinary macOS app window (Workspace, Settings) so summoning it
// opens in the user's CURRENT Space — including native fullscreen app Spaces —
// without switching back to a previous Space, without dragging across Spaces on
// swipe, and without making the window permanently always-on-top.
function applyActiveSpaceWindowBehavior(browserWindow) {
  if (!isMac || !browserWindow || (typeof browserWindow.isDestroyed === "function" && browserWindow.isDestroyed())) {
    return false;
  }
  try {
    const { msgPtr, msgULong, msgVoidULong } = initObjc();
    if (typeof browserWindow.getNativeWindowHandle !== "function") return false;
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return false;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return false;

    const current = Number(msgULong(nsWindow, selCollectionBehavior)) || 0;
    const clearMask =
      NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorFullScreenPrimary |
      NSWindowCollectionBehaviorFullScreenNone;
    const setMask =
      NSWindowCollectionBehaviorMoveToActiveSpace |
      NSWindowCollectionBehaviorFullScreenAuxiliary;
    const next = (current & ~clearMask) | setMask;
    if (next !== current) {
      msgVoidULong(nsWindow, selSetCollectionBehavior, next);
    }
    return true;
  } catch {
    return false;
  }
}

function moveWindowToWorkAreaIfNeeded(win, workArea) {
  if (!win || !workArea || typeof win.getBounds !== "function" || typeof win.setBounds !== "function") {
    return false;
  }
  if (!Number.isFinite(workArea.width) || !Number.isFinite(workArea.height) || workArea.width <= 0 || workArea.height <= 0) {
    return false;
  }
  let bounds;
  try { bounds = win.getBounds(); } catch { return false; }
  if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return false;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const alreadyOnDisplay = cx >= workArea.x
    && cx <= workArea.x + workArea.width
    && cy >= workArea.y
    && cy <= workArea.y + workArea.height;
  if (alreadyOnDisplay) return false;

  const width = Math.min(bounds.width, workArea.width);
  const height = Math.min(bounds.height, workArea.height);
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + (workArea.height - height) / 2);
  try {
    win.setBounds({ x, y, width: Math.round(width), height: Math.round(height) });
    return true;
  } catch {
    return false;
  }
}

function summonMacWindowToActiveSpace(win, {
  getActiveWorkArea,
  skipHideDetach = false,
  app = null,
  isFullscreenSpaceFn = isActiveMacSpaceFullscreen,
} = {}) {
  if (!isMac || !win || (typeof win.isDestroyed === "function" && win.isDestroyed())) {
    return { ok: false, inFullscreenSpace: false };
  }
  try {
    if (typeof win.setAlwaysOnTop === "function" && typeof win.isAlwaysOnTop === "function" && win.isAlwaysOnTop()) {
      win.setAlwaysOnTop(false);
    }
    ensureNormalMacWindowLevel(win);
    if (typeof win.isMinimized === "function" && win.isMinimized() && typeof win.restore === "function") {
      win.restore();
    }
    // Detach from any previous Space before ordering front so macOS WindowServer
    // moves the window into the current Space instead of switching back to the old Space.
    if (!skipHideDetach && typeof win.isVisible === "function" && win.isVisible() && typeof win.hide === "function") {
      win.hide();
    }
    if (typeof getActiveWorkArea === "function") {
      const activeArea = getActiveWorkArea();
      if (activeArea) moveWindowToWorkAreaIfNeeded(win, activeArea);
    }
    const inFullscreenSpace = typeof isFullscreenSpaceFn === "function" ? Boolean(isFullscreenSpaceFn()) : false;
    const appliedNative = applyActiveSpaceWindowBehavior(win);
    if (app && typeof app.focus === "function") {
      try { app.focus({ steal: true }); } catch {}
    }
    if (!appliedNative && typeof win.setVisibleOnAllWorkspaces === "function") {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      if (typeof win.show === "function") win.show();
      const timer = setTimeout(() => {
        if (!win.isDestroyed()) {
          try { win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true }); } catch {}
        }
      }, 150);
      if (timer && typeof timer.unref === "function") timer.unref();
      return { ok: true, inFullscreenSpace };
    }
    if (typeof win.show === "function") win.show();
    ensureNormalMacWindowLevel(win);
    return { ok: true, inFullscreenSpace };
  } catch {
    return { ok: false, inFullscreenSpace: false };
  }
}

// Configures the pet's Companion Chat Panel on macOS:
// - Cross-Space visible across ordinary & fullscreen Spaces (`CanJoinAllSpaces | FullScreenAuxiliary`)
// - Floats calmly at `NSFloatingWindowLevel` (above normal apps, BELOW OS Chinese IME
//   candidate windows and BELOW the pet's SkyLight private space — never occludes IME!)
// - Never hides on app deactivate (`hidesOnDeactivate = false`, `canHide = false`)
// - Never delegates into the SkyLight private space so native keyboard focus and IME work cleanly.
function applyCompanionPanelBehavior(browserWindow) {
  if (!isMac || !browserWindow || (typeof browserWindow.isDestroyed === "function" && browserWindow.isDestroyed())) {
    return false;
  }
  try {
    if (typeof browserWindow.getNativeWindowHandle !== "function") return false;
    const { msgPtr, msgULong, msgVoidULong, msgVoidLong, msgVoidBool } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return false;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return false;

    const current = Number(msgULong(nsWindow, selCollectionBehavior)) || 0;
    const clearMask =
      NSWindowCollectionBehaviorMoveToActiveSpace |
      NSWindowCollectionBehaviorFullScreenPrimary |
      NSWindowCollectionBehaviorFullScreenNone |
      NSWindowCollectionBehaviorFullScreenAllowsTiling;
    const setMask =
      NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorFullScreenAuxiliary |
      NSWindowCollectionBehaviorIgnoresCycle |
      NSWindowCollectionBehaviorFullScreenDisallowsTiling;
    const next = (current & ~clearMask) | setMask;
    if (next !== current) {
      msgVoidULong(nsWindow, selSetCollectionBehavior, next);
    }
    msgVoidBool(nsWindow, selSetCanHide, false);
    msgVoidBool(nsWindow, selSetHidesOnDeactivate, false);
    msgVoidBool(nsWindow, selSetIgnoresMouseEvents, false);
    msgVoidLong(nsWindow, selSetAnimationBehavior, NSWindowAnimationBehaviorNone);
    msgVoidLong(nsWindow, selSetLevel, NSFloatingWindowLevel);
    return true;
  } catch {
    return false;
  }
}

// Configures Workspace and Settings as genuine ordinary macOS application windows:
// - Managed desktop window participating in Window menu, Mission Control, and Cmd+`
// - Supports native macOS fullscreen (`FullScreenPrimary`)
// - Explicitly strips floating / cross-Space / fullscreen-auxiliary bits so macOS
//   never floats the window over a third-party Fullscreen Space
// - Standard normal window level (0), canHide=true, hidesOnDeactivate=false
function applyOrdinaryMacWindowBehavior(browserWindow) {
  if (!isMac || !browserWindow || (typeof browserWindow.isDestroyed === "function" && browserWindow.isDestroyed())) {
    return false;
  }
  try {
    if (typeof browserWindow.getNativeWindowHandle !== "function") return false;
    const { msgPtr, msgULong, msgVoidULong, msgVoidLong, msgVoidBool } = initObjc();
    const nsView = nativeHandleToPointer(browserWindow.getNativeWindowHandle());
    if (!nsView) return false;
    const nsWindow = msgPtr(nsView, selWindow);
    if (!nsWindow) return false;

    const current = Number(msgULong(nsWindow, selCollectionBehavior)) || 0;
    const clearMask =
      NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorMoveToActiveSpace |
      NSWindowCollectionBehaviorTransient |
      NSWindowCollectionBehaviorStationary |
      NSWindowCollectionBehaviorIgnoresCycle |
      NSWindowCollectionBehaviorFullScreenAuxiliary |
      NSWindowCollectionBehaviorFullScreenNone |
      NSWindowCollectionBehaviorFullScreenAllowsTiling |
      NSWindowCollectionBehaviorFullScreenDisallowsTiling |
      NSWindowCollectionBehaviorAuxiliary |
      NSWindowCollectionBehaviorCanJoinAllApplications;
    const setMask =
      NSWindowCollectionBehaviorManaged |
      NSWindowCollectionBehaviorParticipatesInCycle |
      NSWindowCollectionBehaviorFullScreenPrimary;
    const next = (current & ~clearMask) | setMask;
    if (next !== current) {
      msgVoidULong(nsWindow, selSetCollectionBehavior, next);
    }
    msgVoidLong(nsWindow, selSetLevel, NSNormalWindowLevel);
    msgVoidBool(nsWindow, selSetCanHide, true);
    msgVoidBool(nsWindow, selSetHidesOnDeactivate, false);
    return true;
  } catch {
    return false;
  }
}

function isOrdinaryWindowOrdered(win) {
  try {
    if (isMac && typeof win.getNativeWindowHandle === "function") {
      const { msgPtr, msgBool } = initObjc();
      const view = nativeHandleToPointer(win.getNativeWindowHandle());
      const window = view && msgPtr(view, selWindow);
      // Electron's isVisible includes an occlusion check. An ordinary window
      // in a different Space can still be ordered in AppKit.
      if (window) return Boolean(msgBool(window, selIsVisible));
    }
  } catch {}
  return win.isVisible?.() === true;
}

function revealOrdinaryMacWindow(win, {
  isOrdered = isOrdinaryWindowOrdered,
  isAppFrontmost = () => getFrontmostMacApp()?.pid === process.pid,
} = {}) {
  if (win.isMinimized?.()) win.restore?.();
  if (win.isFocused?.() && isAppFrontmost()) return;
  // Order the existing target first, then let Electron perform the normal
  // activation and key-window transition once. Calling makeKeyAndOrderFront:
  // through FFI can re-enter Electron's V8 focus callbacks synchronously.
  if (isOrdered(win)) win.moveTop?.();
  win.show();
}

module.exports = {
  applyStationaryCollectionBehavior,
  deDelegateWindowFromStationarySpace,
  applyActiveSpaceWindowBehavior,
  applyCompanionPanelBehavior,
  applyOrdinaryMacWindowBehavior,
  revealOrdinaryMacWindow,
  ensureNormalMacWindowLevel,
  getNativeWindowLevel,
  isNativeKeyWindow,
  getMacWindowInteractionState,
  ensureMacCompanionCandidateSpace,
  isActiveMacSpaceFullscreen,
  isMacAppActive,
  getFrontmostMacApp,
  moveWindowToWorkAreaIfNeeded,
  summonMacWindowToActiveSpace,
  __test: {
    runDeDelegateTransaction,
    resolveSkyLightDeDelegateApi,
  },
};
