"use strict";

const { isLocalEndpointUrl } = require("../memory/schema");
const { desktopIntent, mentions, normalize, BLOCKED, SETTINGS, PRIVATE_WINDOW, SAFE_SETTINGS_PAGES, UNSAFE_CONTROL } = require("./request-scope");

const TIMEOUT_MS = 8000;
const SCOPE_MS = 60_000;
const STRING = { type: "string", minLength: 1, maxLength: 120 };
const WINDOW = { type: "integer", minimum: 1, maximum: 0xffffffff };
const TEXT = { type: "string", minLength: 1, maxLength: 1500 };
const COORD = { type: "integer", minimum: -32000, maximum: 32000 };
const DELTA = { type: "integer", minimum: -70, maximum: 70 };
const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const choice = (...values) => ({ type: "string", enum: values });
const onWindow = { windowId: WINDOW };
const withApp = { application: STRING, bundleId: STRING };
const definitions = {
  get_running_apps: ["List running GUI app names and bundle identifiers.", object({})],
  get_active_app: ["Identify the foreground app without reading its content.", object({})],
  get_displays: ["List connected displays and their sizes.", object({})],
  get_computer_environment: ["Read macOS version and Computer Use permission status.", object({})],
  get_windows: ["List window IDs for the app named in the latest request. Pass application as the name the user used. Omit it to list window metadata or reuse the authorized app.", object(withApp)],
  open_application: ["Open the app named in the latest request. Supply its literal name from the request; the OS resolves it.", object(withApp)],
  focus_window: ["Raise or restore an observed window for the current app.", object(onWindow, ["windowId"])],
  inspect_ui: ["Inspect an observed window's AX controls and numeric display values. Optional role or query narrows the read. For a display value try AXStaticText. This is an observation only.", object({
    ...onWindow, query: STRING, role: { ...STRING, pattern: "^AX[A-Za-z]+$" },
  }, ["windowId"])],
  ui_element: ["Press one explicitly named visible control, or write the exact user-supplied text to one editable control. Choose the fresh elementId from inspect_ui. set_text writes and verifies the new text.", object({
    ...onWindow, elementId: { ...STRING, pattern: "^[a-f0-9-]{36}$" },
    operation: choice("press", "set_text"), text: TEXT,
  }, ["windowId", "elementId", "operation"])],
  type_text: ["Type the exact text requested by the user into the verified focused editor in this window. Prefer ui_element set_text when the intended editor has a fresh element ID.", object({
    ...onWindow, text: TEXT,
  }, ["windowId", "text"])],
  press_keys: ["Perform one explicitly requested shortcut. Command+N creates a blank document using the named app's native New action. After Command+N, inspect_ui accepts the returned verified windowId directly. Inspect it before typing.", object({
    ...withApp, ...onWindow, key: choice("n", "a", "m", "escape"),
    modifiers: { type: "array", maxItems: 1, items: choice("command") },
  }, ["key"])],
  computer_mouse: ["Scroll once at a point inside the observed authorized window. Use global logical coordinates. Coordinates are only supported for scrolling.", object({
    ...onWindow, operation: choice("scroll"), x: COORD, y: COORD, deltaX: DELTA, deltaY: DELTA,
  }, ["windowId", "operation", "x", "y", "deltaY"])],
  get_screen: ["Capture the specifically requested, authorized window once. Window pixels only.", object(onWindow, ["windowId"])],
};

const error = (code, message, status = "not_executed") => ({ status, code, error: message });
const DISCOVERY = new Set(["get_running_apps", "get_active_app", "get_displays", "get_computer_environment", "get_windows"]);
const NATIVE_PREPARE = new Set(["focus_window", "ui_element", "computer_mouse", "press_keys", "type_text"]);

function valid(schema, value) {
  if (schema.type === "string") return typeof value === "string" && value.length >= (schema.minLength ?? 0) && value.length <= (schema.maxLength ?? Infinity)
    && !value.includes("\0") && (!schema.enum || schema.enum.includes(value)) && (!schema.pattern || new RegExp(schema.pattern).test(value));
  if (schema.type === "integer") return Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum;
  if (schema.type === "array") return Array.isArray(value) && value.length <= schema.maxItems && value.every((item) => valid(schema.items, item));
  return value && typeof value === "object" && !Array.isArray(value)
    && schema.required.every((key) => Object.hasOwn(value, key))
    && Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && valid(schema.properties[key], item));
}

function operation(name, args) {
  if (name === "ui_element") return args.operation === "press" ? "click" : "type";
  if (name === "press_keys") return args.key === "n" ? "newDocument" : "shortcut";
  return {
    open_application: "open", focus_window: "focus", inspect_ui: "read", type_text: "type", get_screen: "screenshot", computer_mouse: "scroll",
  }[name];
}

function grantMessage(intent, goal, endpoint, zh, application, window, image) {
  const labels = {
    open: ["打开应用", "Open app"], focus: ["切换或恢复窗口", "Raise or restore window"],
    newDocument: ["新建空白文稿", "Create blank document"], type: ["输入明确指定的文字", "Enter explicitly supplied text"],
    click: ["点击明确指定的控件", "Press the explicitly named control"], shortcut: ["执行明确指定的快捷键", "Press the specified shortcut"],
    scroll: ["滚动一次", "Scroll once"],
  };
  const actions = Object.keys(labels).filter((key) => intent[key]).map((key) => labels[key][zh ? 0 : 1]);
  const readsContents = (intent.read || intent.type || intent.click || intent.newDocument) && !PRIVATE_WINDOW.test(application.bundleId);
  const data = readsContents
    ? (zh ? "应用和窗口标识、必要的 AX 控件标签与状态、请求的显示值及操作核验结果" : "App and window identifiers, necessary AX labels and state, requested display values, and verification results")
    : (zh ? "应用和窗口标识及操作结果" : "App and window identifiers and operation results");
  const host = new URL(endpoint).host;
  const share = zh
    ? "发送给 " + host + " 的范围为" + data + (image ? "，以及一张指定窗口截图。" : "。")
    : "Share " + data + (image ? " and one screenshot of that window" : "") + " with " + host + ".";
  const windowScope = window ? `#${window.windowId}` : (zh ? "当前任务中首次绑定的窗口" : "First verified window for this task");
  return {
    action: "computer_use", clientLabel: application.name || application.bundleId, sessionTitle: windowScope,
    message: zh
      ? `当前任务\n${goal.slice(0, 480)}\n\n允许 ${actions.join("、") || "读取窗口状态"}。\n${share}\n授权在本轮结束、停止或 60 秒后失效。`
      : `Current task\n${goal.slice(0, 480)}\n\nAllow ${actions.join(", ") || "window observation"}.\n${share}\nApproval ends with this turn.`,
  };
}

function createComputerUse({ adapter, getPreferences, onScopeStart = () => {}, onScopeEnd = () => {}, now = Date.now }) {
  function policy() {
    const prefs = getPreferences();
    return { enabled: Boolean(adapter && prefs.computerUseEnabled), remoteImages: prefs.computerUseRemoteImages === true };
  }

  function beginTurn({ endpoint, imageInput, language, stop, goal, intent = desktopIntent(goal) }) {
    const controller = new AbortController();
    const remote = !isLocalEndpointUrl(endpoint);
    const windows = new Map();
    const attempted = new Set();
    let native;
    let catalog;
    let scope;
    let pending;
    let timer;
    let expires = Infinity;
    let steps = 0;
    let closed = false;
    let started = false;

    function close() {
      if (closed) return;
      closed = true;
      pending = undefined;
      scope = undefined;
      windows.clear();
      controller.abort();
      clearTimeout(timer);
      native?.close();
      if (started) onScopeEnd(stop);
    }

    function canCapture() {
      return Boolean(intent?.screenshot && imageInput && (!remote || policy().remoteImages));
    }

    function status() {
      if (!policy().enabled) return error("disabled", "Computer Use is off in Settings.");
      if (!intent || intent.complex) return error("unsupported", "This request is outside basic Computer Use.", "unsupported");
      if (closed || now() >= expires) return error("scope_ended", "This Computer Use task has ended.", "cancelled");
      return null;
    }

    async function catalogFor(signal) {
      if (catalog) return catalog;
      const result = await native.run("get_application_catalog", {}, signal);
      catalog = result?.apps;
      return catalog || [];
    }

    async function resolveApplication(proposal, signal) {
      const apps = (await catalogFor(signal)).filter((app) => app.bundleId);
      // Initial scope comes from a single named app in the real user message.
      // A model-proposed app is a lookup hint and grants nothing by itself.
      const matches = apps.filter((app) => [app.bundleId, app.name, app.bundleId.split(".").at(-1), ...(app.aliases || [])]
        .some((label) => label?.length >= 2 && mentions(intent.text, label)));
      const unique = [...new Map(matches.map((app) => [app.bundleId.toLowerCase(), app])).values()];
      if (unique.length > 1) return null;
      if (!unique.length && intent.front) {
        const active = (await native.run("get_active_app", {}, signal)).active;
        if (active?.bundleId && !BLOCKED.test(active.bundleId)) unique.push({ ...active, name: active.bundleId });
      }
      const app = unique[0];
      if (!app || !proposal) return app || null;
      const aliases = [app.bundleId, app.name, app.bundleId.split(".").at(-1), ...(app.aliases || [])].map(normalize);
      return aliases.includes(normalize(proposal)) ? app : null;
    }

    function offers(name) {
      if (!intent) return false;
      const selection = {
        get_running_apps: intent.apps, get_active_app: intent.front, get_displays: intent.display,
        get_computer_environment: intent.system, get_windows: intent.windows || intent.read || intent.focus
          || intent.type || intent.click || intent.newDocument || intent.shortcut || intent.scroll || intent.screenshot,
        open_application: intent.open, focus_window: intent.focus,
        inspect_ui: intent.read || intent.type || intent.click || intent.screenshot || intent.newDocument,
        ui_element: intent.type || intent.click,
        type_text: intent.type && !intent.newDocument,
        press_keys: intent.newDocument || intent.shortcut,
        computer_mouse: intent.scroll, get_screen: canCapture(),
      };
      return selection[name] === true;
    }

    function permitted(name, op, args) {
      if (DISCOVERY.has(name)) {
        if (name === "get_running_apps") return intent.apps;
        if (name === "get_active_app") return intent.front;
        if (name === "get_displays") return intent.display;
        if (name === "get_computer_environment") return intent.system;
        return intent.windows || intent.read || intent.screenshot || intent.open || intent.focus || intent.type || intent.click || intent.newDocument || intent.shortcut || intent.scroll;
      }
      if (name === "inspect_ui") return intent.read || intent.type || intent.click || intent.screenshot || intent.newDocument;
      if (name === "get_screen") return canCapture();
      if (name === "ui_element" && op === "click") return intent.click;
      if (op === "type") return intent.type && intent.literal === args.text && !/[\u0000-\u001f\u007f]/.test(args.text);
      if (name === "press_keys") {
        const cmd = args.modifiers?.[0] === "command";
        if (args.key === "n") return cmd && intent.newDocument;
        if (args.key === "a") return cmd && /全选|全選|select all|(?:command|cmd|⌘)\s*\+?\s*a\b/i.test(intent.text);
        if (args.key === "m") return cmd && /最小化|minimi[sz]e|(?:command|cmd|⌘)\s*\+?\s*m\b/i.test(intent.text);
        return !cmd && /escape|\besc\b|取消对话框|关闭对话框/i.test(intent.text);
      }
      return Boolean(intent[op]);
    }

    async function prepare(name, args, { signal }) {
      const stopped = status();
      if (stopped) return stopped;
      const op = operation(name, args);
      if (!valid(definitions[name][1], args) || (name === "computer_mouse" && !(args.deltaY || args.deltaX))) {
        return error("invalid_args", "Invalid Computer Use arguments.");
      }
      if (!permitted(name, op, args)) return error("outside_request", "This operation is outside the latest user's requested scope.");
      if (attempted.has(op) && op !== "read") return error("already_attempted", "The operation was already attempted in this turn. Do not repeat it.");
      if (steps++ >= 12) {
        close();
        return error("budget", "The basic operation budget ended. Report what was actually verified.");
      }
      signal?.throwIfAborted();
      if (!started) { started = true; onScopeStart(stop); }
      pending = undefined;
      native ??= adapter.begin();
      const prepSignal = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(TIMEOUT_MS)].filter(Boolean));
      const proposal = args.bundleId || args.application;
      const window = args.windowId ? windows.get(args.windowId) : null;
      if (args.windowId && !window) return error("stale_window", "Get the authorized application's windows in this turn first.");
      const newDocument = name === "press_keys" && args.key === "n";
      const windowList = name === "get_windows";
      const needsApp = !DISCOVERY.has(name) || (windowList && (proposal || scope || !intent.windows));
      const application = needsApp || windowList ? scope?.app || await resolveApplication(proposal || window?.bundleId, prepSignal) : null;
      if (needsApp && !application) return error("unknown_target", "Name one app in the current request. Its identity could not be resolved.");
      if ((scope && proposal && ![scope.app.bundleId, scope.app.name, scope.app.bundleId.split(".").at(-1), ...(scope.app.aliases || [])]
        .map(normalize).includes(normalize(proposal))) || (window && normalize(window.bundleId) !== normalize(application.bundleId))) {
        return error("scope_changed", "That app is outside this task's scope.");
      }
      if (scope?.windowId && window && (scope.windowId !== window.windowId || scope.pid !== window.pid)) {
        return error("scope_changed", "That window is outside this task's authorization.");
      }
      if (application && BLOCKED.test(application.bundleId)) return error("protected_app", "This app is reserved for manual or native Agent control.", "unsupported");
      const settings = application && SETTINGS.test(application.bundleId);
      if (settings && !["open", "focus", "read", "click", undefined].includes(op)) {
        return error("protected_operation", "System Settings allows ordinary navigation and non-sensitive reads only.", "unsupported");
      }
      if (application && PRIVATE_WINDOW.test(application.bundleId) && ["inspect_ui", "ui_element", "type_text", "computer_mouse"].includes(name)) {
        return error("protected_content", "Private application contents and editors are outside basic Computer Use.", "unsupported");
      }
      if (name === "get_screen" && (settings || PRIVATE_WINDOW.test(application.bundleId))) {
        return error("protected_capture", "Screen capture is unavailable for this protected window.", "unsupported");
      }
      if ((NATIVE_PREPARE.has(name) || name === "inspect_ui") && !adapter.permissions().accessibility) return error("accessibility", "Grant macOS Accessibility to Character OS.");
      if (name === "get_screen" && !adapter.permissions().screenRecording) return error("screen_recording", "Grant macOS Screen Recording to Character OS.");

      const nativeArgs = name === "get_windows"
        ? { bundleId: application?.bundleId, includeTitles: false }
        : name === "open_application" || newDocument
          ? { bundleId: application.bundleId, ...(scope?.pid ? { pid: scope.pid } : {}), ...(window ? { windowId: window.windowId, pid: window.pid } : {}) }
          : name === "inspect_ui" ? {
            ...args, ...(settings ? { settings: [...SAFE_SETTINGS_PAGES] } : {}),
          } : op === "type" ? { ...args, replace: intent.replace } : args;
      const command = newDocument ? "new_document" : name;
      if (NATIVE_PREPARE.has(name) && !newDocument) {
        if (!window) return error("window_required", "This action needs a verified window.");
        const checked = await native.run("prepare_action", { windowId: window.windowId, command, actionArgs: nativeArgs }, prepSignal);
        if (checked.status !== "ok") return checked;
        if (op === "click") {
          const label = normalize(checked.target?.control);
          if (!label || !mentions(intent.text, label) || UNSAFE_CONTROL.test(label)
            || (settings && (!SAFE_SETTINGS_PAGES.has(label) || !["AXButton", "AXRow", "AXCell", "AXRadioButton"].includes(checked.target.role)))) {
            return error("control_denied", "The exact control is outside the approved ordinary operation.", "unsupported");
          }
        }
      }
      prepSignal.throwIfAborted();
      pending = { name, args, nativeArgs, command, app: application, window, op };
      if (DISCOVERY.has(name) || scope) return { proceed: true };
      return { confirm: grantMessage(intent, goal, endpoint, /^zh/i.test(language || ""), application, window, canCapture()) };
    }

    async function execute(name, args, { signal, confirmation, onStage }) {
      const work = pending;
      pending = undefined;
      const stopped = status();
      if (stopped) return stopped;
      if (!work || work.name !== name || work.args !== args || (!DISCOVERY.has(name) && !scope && confirmation?.action !== "computer_use")) {
        return error("approval_expired", "The operation grant is missing or expired.");
      }
      const { window, app, op, nativeArgs, command } = work;
      if (!scope && op) {
        scope = { app, windowId: window?.windowId, pid: window?.pid };
        expires = now() + SCOPE_MS;
        timer = setTimeout(() => { close(); stop?.(); }, SCOPE_MS);
        timer.unref?.();
      }
      if (window && scope && !scope.windowId) {
        if (scope.pid && scope.pid !== window.pid) return error("scope_changed", "The authorized application process changed.");
        scope.windowId = window.windowId;
        scope.pid = window.pid;
      }
      const runSignal = AbortSignal.any([controller.signal, signal].filter(Boolean));
      runSignal.throwIfAborted();
      onStage(DISCOVERY.has(name) || op === "read" || op === "screenshot" ? "observing" : "operating");
      if (op && op !== "read") attempted.add(op);
      const result = await native.run(command, nativeArgs, runSignal);
      if (runSignal.aborted || result.status === "cancelled") {
        close();
        return error("stopped", "Computer Use stopped.", "cancelled");
      }
      if (!policy().enabled || (name === "get_screen" && !canCapture())) {
        close();
        return error("disabled", "Computer Use sharing was disabled.", "cancelled");
      }
      if (name === "get_windows" && result.status === "ok") {
        for (const item of result.windows) windows.set(item.windowId, item);
        if (scope?.windowId) return { ...result, windows: result.windows.filter((item) => item.windowId === scope.windowId && item.pid === scope.pid) };
      }
      if (scope && op && result.status === "ok" && Number.isInteger(result.pid)) scope.pid = result.pid;
      if (name === "open_application" && result.status === "ok") return { ...result, app: app.name, bundleId: app.bundleId };
      if (command === "new_document" && result.status === "ok" && scope) {
        const { window: created, ...verification } = result;
        if (!created || created.windowId !== result.windowId || created.pid !== scope.pid || created.bundleId !== scope.app.bundleId) {
          close();
          return { ...error("new_window_unavailable", "The new window was created but could not be bound for further actions.", "partial"), verification: result.verification };
        }
        scope.windowId = created.windowId;
        windows.clear();
        windows.set(created.windowId, created);
        return verification;
      }
      if (op && op !== "read" && ["error", "unverified", "partial"].includes(result.status)) {
        // A mutation may already have happened. Bail out instead of letting the
        // model try a second input path or another window.
        close();
      }
      return result;
    }

    return {
      prepare, execute, close, revoke: close, offers,
      canSendImages: () => !closed && policy().enabled && canCapture(),
      enabled: policy().enabled && Boolean(intent) && !intent.complex,
    };
  }

  const tools = Object.fromEntries(Object.entries(definitions).map(([name, [description, parameters]]) => [name, {
    name, description, parameters, computerUse: true, noReplay: true, timeoutMs: TIMEOUT_MS,
    prepareConfirmation: (args, context) => context.computerUse?.prepare(name, args, context) ?? error("unavailable", "Computer Use is unavailable."),
    onConfirmationDeclined: (context) => context.computerUse?.revoke(),
    execute: (args, context) => context.computerUse?.execute(name, args, context) ?? error("unavailable", "Computer Use is unavailable."),
  }]));
  return { beginTurn, tools, permissions: () => adapter?.permissions() || { supported: false } };
}

module.exports = { createComputerUse };
