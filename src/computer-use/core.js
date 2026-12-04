"use strict";

const { isLocalEndpointUrl } = require("../memory/schema");

const MAX_STEPS = 12;
const MAX_DURATION_MS = 120_000;
const MAX_CAPTURE_COUNT = 2;
const OP_TIMEOUT_MS = 6500;
const BUNDLE = { type: "string", pattern: "^[a-zA-Z0-9]+(?:[._-][a-zA-Z0-9]+)+$", maxLength: 180 };
const WINDOW = { type: "integer", minimum: 1, maximum: 0xffffffff };
const COORD = { type: "integer", minimum: -32000, maximum: 32000 };
const SIZE = { type: "integer", minimum: 1, maximum: 16000 };
const TEXT = { type: "string", minLength: 1, maxLength: 2000 };
const ELEMENT = { type: "string", pattern: "^[a-f0-9-]{36}$" };
const LOCAL_KEYWORDS = ["enter", "tab", "space", "backspace", "escape", "home", "pageup", "delete", "end", "pagedown", "left", "right", "down", "up"];
const KEYS = [..."abcdefghijklmnopqrstuvwxyz0123456789", ...LOCAL_KEYWORDS];
const MODIFIERS = ["shift", "control", "option", "command"];
const BLOCKED_CONTROL = /^(?:ai\.junyuchen\.characteros|com\.apple\.(?:systempreferences|systemsettings|securityagent|SecurityAgent|keychainaccess|loginwindow|authorizationhost|CoreServicesUIAgent))$/i;

const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const choice = (...values) => ({ type: "string", enum: values });
const target = { windowId: WINDOW };
const region = object({ x: COORD, y: COORD, width: SIZE, height: SIZE }, ["x", "y", "width", "height"]);
const definitions = {
  get_computer_environment: ["Get the computer platform, OS release, architecture and desktop permission status.", object({})],
  get_displays: ["Get displays and global macOS logical coordinate mapping.", object({})],
  get_running_apps: ["List currently running GUI apps and their bundle IDs. Agent sessions use list_agent_sessions.", object({})],
  get_active_app: ["Identify the foreground macOS application.", object({})],
  get_windows: ["List currently visible windows and their bounds. Optionally filter by an exact bundle ID. Observe the target with this tool before any other window tool.", object({ bundleId: BUNDLE })],
  inspect_ui: ["Inspect the live Accessibility tree of a visible window. Optionally look for controls by label substring or AX role. Returns short-lived element IDs and control state. Window contents require user confirmation.", object({
    ...target,
    query: { type: "string", minLength: 1, maxLength: 100 },
    role: { type: "string", pattern: "^AX[A-Za-z]+$", maxLength: 64 },
  }, ["windowId"])],
  ui_element: ["Read or operate an Accessibility element from inspect_ui. Prefer this to coordinates. Use set_text to replace existing editable text. A control press can have external effects.", object({
    ...target, elementId: ELEMENT, operation: choice("press", "expand", "select", "focus", "read_text", "set_text"), text: TEXT,
  }, ["windowId", "elementId", "operation"])],
  computer_mouse: ["Operate within a freshly observed window. Use global logical points; provide toX/toY for a drag and deltaY (plus optional deltaX) for scroll. Prefer Accessibility for identified controls.", object({
    ...target, operation: choice("move", "click", "double_click", "right_click", "drag", "scroll"),
    x: COORD, y: COORD, toX: COORD, toY: COORD,
    deltaX: { type: "integer", minimum: -90, maximum: 90 },
    deltaY: { type: "integer", minimum: -90, maximum: 90 },
  }, ["windowId", "operation", "x", "y"])],
  type_text: ["Type Unicode text into the verified focused editable control inside the target window. Prefer ui_element set_text for replacement.", object({ ...target, text: TEXT }, ["windowId", "text"])],
  press_keys: ["Press one key with optional modifiers in the verified focused control of the target window.", object({
    ...target, key: choice(...KEYS), modifiers: { type: "array", items: choice(...MODIFIERS), maxItems: 4, uniqueItems: true },
  }, ["windowId", "key"])],
  computer_clipboard: ["Read or replace the machine's plain-text clipboard with explicit user confirmation. Writing can replace other clipboard formats.", object({ operation: choice("read", "write"), text: TEXT }, ["operation"])],
  open_application: ["Open an application by exact macOS bundle ID. Use Agent tools for Coding Agent operations and open_file for user files or folders.", object({ bundleId: BUNDLE }, ["bundleId"])],
  focus_window: ["Focus a specific visible window from the latest get_windows result and verify it becomes active.", object(target, ["windowId"])],
  get_screen: ["Capture a window (preferred), a region on one display, or an explicitly requested full display. Requires an image-capable model, Screen Recording permission and user confirmation. Coordinates are global logical points. Specify a windowId OR displayId with an optional region.", object({
    ...target, displayId: { type: "integer", minimum: 1, maximum: 0xffffffff }, region,
  })],
};

const METADATA = new Set(["get_computer_environment", "get_displays", "get_running_apps", "get_active_app", "get_windows"]);
const NATIVE_PREPARE = new Set(["focus_window", "ui_element", "computer_mouse", "press_keys", "type_text"]);
const formError = (message) => ({ status: "error", error: message });

function valid(schema, value) {
  if (schema.type === "string") {
    return typeof value === "string" && value.length >= (schema.minLength || 0)
      && value.length <= (schema.maxLength || Infinity) && !value.includes("\0")
      && (!schema.enum || schema.enum.includes(value)) && (!schema.pattern || new RegExp(schema.pattern).test(value));
  }
  if (schema.type === "integer") return Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum;
  if (schema.type === "array") {
    return Array.isArray(value) && value.length <= schema.maxItems
      && (!schema.uniqueItems || new Set(value).size === value.length) && value.every((item) => valid(schema.items, item));
  }
  return value && typeof value === "object" && !Array.isArray(value)
    && schema.required.every((key) => Object.hasOwn(value, key))
    && Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && valid(schema.properties[key], item));
}

function validateArgs(name, args) {
  if (!valid(definitions[name][1], args)) return false;
  if (name === "ui_element" || name === "computer_clipboard") {
    return (args.operation === "set_text" || args.operation === "write") === Object.hasOwn(args, "text");
  }
  if (name === "get_screen") return args.windowId ? args.displayId === undefined && !args.region : args.displayId !== undefined;
  if (name !== "computer_mouse") return true;
  const drag = args.operation === "drag";
  const scroll = args.operation === "scroll";
  return drag === Object.hasOwn(args, "toX") && drag === Object.hasOwn(args, "toY")
    && scroll === Object.hasOwn(args, "deltaY") && (scroll || !Object.hasOwn(args, "deltaX"))
    && (!scroll || Boolean(args.deltaX || args.deltaY));
}

function consentMessage(name, args, context, label, reusable) {
  const destination = context.remote
    ? (context.zh ? "发送给模型端点" : "Share with model endpoint") + " " + new URL(context.endpoint).host
    : (context.zh ? "发送给本机端点" : "Share with loopback model endpoint") + " " + new URL(context.endpoint).host;
  const targetLabel = label?.control ? " · " + label.control : "";
  if (name === "get_screen") {
    const scope = args.windowId ? (context.zh ? "指定窗口" : "Target window")
      : args.region ? (context.zh ? "指定屏幕区域" : "Display region")
        : (context.zh ? "整个显示器" : "Entire display");
    const detail = args.region
      ? `(${args.region.x}, ${args.region.y}, ${args.region.width} × ${args.region.height})`
      : args.windowId || args.displayId;
    return `${scope} #${detail}\n${destination}`;
  }
  if (name === "inspect_ui") return context.zh
    ? `读取此窗口的辅助功能树（含可见标签）\n${destination}`
    : `Read this window's Accessibility tree and visible labels.\n${destination}`;
  if (name === "computer_clipboard") {
    if (args.operation === "read") return (context.zh ? "读取剪贴板中的纯文本" : "Read the current plain-text clipboard") + "\n" + destination;
    return (context.zh ? "用以下文本替换系统剪贴板" : "Replace the system clipboard with this text") + "\n\n" + args.text;
  }
  if (name === "open_application") return (context.zh ? "打开应用" : "Open application") + " " + args.bundleId;
  if (name === "focus_window") return context.zh ? "将此窗口切到前台" : "Bring this window to the foreground.";
  if (name === "type_text" || args.operation === "set_text") {
    const action = args.operation === "set_text" ? (context.zh ? "替换控件现有文字" : "Replace the control's existing text")
      : (context.zh ? "键入以下文字" : "Type the following text");
    return action + targetLabel + "\n\n" + args.text;
  }
  if (args.operation === "read_text") return (context.zh ? "读取控件内容" : "Read text from the control") + targetLabel + "\n" + destination;
  if (name === "press_keys") return (context.zh ? "按键" : "Press") + " " + [...(args.modifiers || []), args.key].join("+") + targetLabel;
  const actionLabel = {
    press: ["点击", "Press"], expand: ["展开", "Expand"], select: ["选中", "Select"], focus: ["聚焦", "Focus"],
    move: ["移动指针", "Move pointer"], scroll: ["滚动", "Scroll"], click: ["单击", "Click"],
    double_click: ["双击", "Double-click"], right_click: ["右击", "Right-click"], drag: ["拖拽", "Drag"],
  }[args.operation];
  const point = args.x === undefined ? "" : ` (${args.x}, ${args.y})`;
  const end = args.operation === "drag" ? ` → (${args.toX}, ${args.toY})`
    : args.operation === "scroll" ? ` Δ(${args.deltaX || 0}, ${args.deltaY})` : "";
  const scope = reusable ? (context.zh ? "\n本轮可在同一窗口继续此类操作。" : "\nAllows the same operation in this window for the current turn.") : "";
  return actionLabel[context.zh ? 0 : 1] + point + end + targetLabel + scope;
}

function createComputerUse({ adapter, getPreferences, onScopeStart = () => {}, onScopeEnd = () => {}, now = Date.now }) {
  function policy() {
    const prefs = getPreferences();
    return { enabled: Boolean(adapter && prefs.computerUseEnabled), remoteImages: prefs.computerUseRemoteImages === true };
  }

  function beginTurn({ endpoint, imageInput, language, stop }) {
    const windows = new Map();
    const grants = new Set();
    const controller = new AbortController();
    let native;
    let steps = 0;
    let startedAt;
    let timer;
    let pending;
    let captures = 0;
    let closed = false;
    const remote = !isLocalEndpointUrl(endpoint);
    const context = { endpoint, remote, zh: /^zh/i.test(language || "") };

    function close() {
      if (closed) return;
      closed = true;
      controller.abort();
      clearTimeout(timer);
      native?.close();
      if (startedAt !== undefined) onScopeEnd(stop);
    }

    function revoke() {
      close();
    }

    function allowed(name) {
      if (!policy().enabled) return formError("Computer Use is off in Settings.");
      if (closed || (startedAt !== undefined && now() - startedAt >= MAX_DURATION_MS)) return formError("The Computer Use scope ended.");
      if (name === "get_screen") {
        if (!imageInput) return formError("This model profile is configured for text only. Use inspect_ui.");
        if (remote && !policy().remoteImages) return formError("Remote screenshots are off in Settings.");
        if (captures >= MAX_CAPTURE_COUNT) return formError("The screenshot limit for this turn was reached.");
      }
      return null;
    }

    async function prepare(name, args, { signal }) {
      const denied = allowed(name);
      if (denied) return denied;
      if (!validateArgs(name, args)) return formError("Invalid Computer Use arguments.");
      signal?.throwIfAborted();
      if (steps >= MAX_STEPS) {
        close();
        return formError("The Computer Use step limit was reached.");
      }
      if (steps++ === 0) {
        startedAt = now();
        timer = setTimeout(() => { close(); stop?.(); }, MAX_DURATION_MS);
        timer.unref?.();
        onScopeStart(stop);
      }
      pending = null;
      const window = args.windowId ? windows.get(args.windowId) : null;
      if (args.windowId && !window) return formError("Observe this window with get_windows in the current turn first.");
      const reading = name === "inspect_ui" || name === "get_screen" || args.operation === "read_text";
      if (window && !reading && BLOCKED_CONTROL.test(window.bundleId)) return formError("This application handles system or Character OS approvals.");
      if (name === "open_application" && BLOCKED_CONTROL.test(args.bundleId)) return formError("Use macOS directly to open security or approval settings.");
      if (NATIVE_PREPARE.has(name) || name === "inspect_ui") {
        if (!adapter.permissions().accessibility) return formError("Grant Accessibility access to Character OS in macOS System Settings.");
      }
      if (name === "get_screen" && !adapter.permissions().screenRecording) {
        return formError("Grant Screen Recording access to Character OS in macOS System Settings.");
      }

      native ??= adapter.begin();
      let label;
      if (NATIVE_PREPARE.has(name)) {
        const result = await native.run("prepare_action", { windowId: args.windowId, command: name, actionArgs: args },
          AbortSignal.any([controller.signal, signal, AbortSignal.timeout(OP_TIMEOUT_MS)].filter(Boolean)));
        if (result.status === "cancelled") close();
        if (result.status !== "ok") return result;
        label = result.target;
      } else if (window) {
        const result = await native.run("describe_window", { windowId: args.windowId },
          AbortSignal.any([controller.signal, signal, AbortSignal.timeout(OP_TIMEOUT_MS)].filter(Boolean)));
        if (result.status === "cancelled") close();
        if (result.status !== "ok") return result;
        label = result.target;
      }
      const reusable = name === "inspect_ui" || (name === "computer_mouse" && ["move", "scroll"].includes(args.operation));
      const grant = reusable ? `${name}:${args.windowId}:${window.pid}:${args.operation || ""}` : null;
      pending = { name, args, grant, preapproved: METADATA.has(name) || (grant && grants.has(grant)) };
      if (pending.preapproved) return { proceed: true };
      const message = consentMessage(name, args, context, label, reusable && name !== "inspect_ui");
      return { confirm: {
        action: "computer_use",
        clientLabel: label?.app || window?.app || "",
        sessionTitle: label?.title || window?.title || (window ? `#${window.windowId}` : ""),
        message,
      } };
    }

    async function execute(name, args, { signal, confirmation, onStage }) {
      const permit = pending;
      pending = null;
      const denied = allowed(name);
      if (denied) return denied;
      if (permit?.name !== name || permit.args !== args || (!permit.preapproved && confirmation?.action !== "computer_use")) {
        return formError("Desktop operation approval is missing or expired.");
      }
      const runSignal = AbortSignal.any([controller.signal, signal].filter(Boolean));
      runSignal.throwIfAborted();
      const observing = METADATA.has(name) || ["inspect_ui", "get_screen"].includes(name)
        || ["read_text", "read"].includes(args.operation);
      onStage(observing ? "observing" : "operating");
      if (name === "get_screen") captures++;
      let result;
      try {
        result = await native.run(name, {
          ...args,
          ...(name === "get_windows" ? { includeTitles: !remote } : {}),
          ...(name === "inspect_ui" ? { includeText: true } : {}),
        }, runSignal);
      } catch (err) {
        if (!runSignal.aborted) throw err;
      }
      if (runSignal.aborted || result.status === "cancelled") {
        close();
        return { status: "cancelled", error: "Computer Use stopped." };
      }
      // A screenshot is released only while the same turn and policy are live.
      if (!policy().enabled || (name === "get_screen" && remote && !policy().remoteImages)) {
        close();
        return formError("Computer Use sharing was disabled.");
      }
      if (name === "get_windows" && result.status === "ok") {
        for (const window of result.windows) windows.set(window.windowId, window);
      }
      if (permit.grant && ["ok", "unverified"].includes(result.status)) grants.add(permit.grant);
      return result;
    }

    return {
      prepare, execute, close, revoke,
      enabled: policy().enabled,
      canCapture: () => imageInput === true && (!remote || policy().remoteImages),
      canSendImages: () => !closed && policy().enabled && (!remote || policy().remoteImages),
    };
  }

  const tools = Object.fromEntries(Object.entries(definitions).map(([name, [description, parameters]]) => [name, {
    name,
    description,
    parameters,
    computerUse: true,
    // Regeneration never observes the desktop or performs another action.
    noReplay: true,
    timeoutMs: OP_TIMEOUT_MS,
    prepareConfirmation: (args, context) => context.computerUse?.prepare(name, args, context) ?? formError("Computer Use is unavailable."),
    onConfirmationDeclined: (context) => context.computerUse?.revoke(),
    execute: (args, context) => context.computerUse?.execute(name, args, context) ?? formError("Computer Use is unavailable."),
  }]));
  return { beginTurn, tools, permissions: () => adapter?.permissions() || { supported: false } };
}

module.exports = { createComputerUse };
