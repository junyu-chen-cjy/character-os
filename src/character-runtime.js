"use strict";

const { randomUUID } = require("node:crypto");

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const terminal = new Set(["completed", "failed", "cancelled", "interrupted", "quota_exhausted"]);
const observationPeriod = 24 * 60 * MINUTE;
const quotaPools = new Set(["codex", "antigravity-gemini", "antigravity-claude-gpt", "gemini-chat"]);

function epoch(value, name) {
  if (typeof value !== "string" || !/(?:Z|[+-]\d\d:\d\d)$/i.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error(name + " needs an ISO date/time with an explicit offset.");
  }
  return Date.parse(value);
}

function scheduleSpec(input, now) {
  const { trigger, action, message } = input;
  if (!["notification", "report"].includes(action)) throw new Error("Choose local notification or read-only work report.");
  if (action === "notification" && (typeof message !== "string" || !message.trim() || message.length > 500)) {
    throw new Error("Enter a notification of 1–500 characters.");
  }
  const bounded = (value, min, max, label) => {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(label + " is outside its supported range.");
    return value;
  };
  const validDays = bounded(input.valid_days ?? 30, 1, 365, "Authorization duration");
  const condition = { type: trigger };
  if (trigger === "at") {
    condition.at = epoch(input.at, "Run time");
    if (condition.at <= now) throw new Error("Run time must be in the future.");
  } else if (trigger === "delay") {
    condition.at = now + 1000 * bounded(input.delay_seconds, 1, 86400, "Delay");
  } else if (trigger === "interval") {
    condition.every = MINUTE * bounded(input.interval_minutes, 15, 7 * 1440, "Interval");
    condition.at = now + condition.every;
  } else if (trigger === "daily") {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.local_time || "")) throw new Error("Use HH:MM for the daily time.");
    condition.time = input.local_time;
    condition.zone = input.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    new Intl.DateTimeFormat("en", { timeZone: condition.zone });
  } else if (trigger === "quota_reset") {
    if (!quotaPools.has(input.pool) || !["short", "weekly"].includes(input.window)) throw new Error("Choose an exact quota pool and window.");
    condition.pool = input.pool;
    condition.window = input.window;
    condition.lead = MINUTE * bounded(input.lead_minutes ?? 15, 1, 180, "Reminder lead time");
  } else if (trigger === "after_task") {
    if (typeof input.dependency !== "string") throw new Error("Select the exact prerequisite task ID.");
    condition.taskId = input.dependency;
  } else {
    throw new Error("Choose a supported trigger.");
  }
  if (condition.at > now + validDays * DAY) throw new Error("The first run is outside the approved authorization period.");
  return {
    condition, action: { type: action, message: message?.trim().slice(0, 500) || "" }, anchor: now,
    authorization: { operation: action, data: "local only", expiresAt: now + validDays * DAY },
    budget: { maxRuns: bounded(input.max_runs ?? 180, 1, 1000, "Run limit"), modelRequests: 0, modelTokens: 0 },
  };
}

function dailyClock(zone) {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  return time => format.format(time).split(", ").map(x => x.trim());
}

function nextDaily(condition, after, lastDay) {
  const clock = dailyClock(condition.zone);
  const start = (Math.floor(after / MINUTE) + 1) * MINUTE;
  // Spring-forward gaps skip that day. The calendar key prevents a second
  // execution during a repeated fall-back hour.
  for (let at = start; at < start + 3 * DAY; at += MINUTE) {
    const [day, time] = clock(at);
    if (day !== lastDay && time === condition.time) return at;
  }
  return null;
}

function initialDue(condition, now) {
  if (condition.at) return condition.at;
  return condition.type === "daily" ? nextDaily(condition, now) : null;
}

function eventFor(task, now, quota, getTask) {
  const c = task.condition;
  if (c.type === "quota_reset") {
    const row = quota?.services?.find(item => item.id === c.pool);
    const window = row?.[c.window === "short" ? "shortWindow" : "weeklyWindow"];
    const reset = Date.parse(window?.resetAt);
    if (window?.status !== "ok" || !(reset > now)) return {};
    const key = "quota:" + reset;
    if (task.lastEventKey === key) return {};
    const at = reset - c.lead;
    return at > now ? { nextAt: at } : { key, note: new Date(reset).toISOString() };
  }
  if (c.type === "after_task") {
    const source = getTask(c.taskId);
    if (source?.stage === "completed") return { key: "dependency:" + source.taskId };
    if (!source || terminal.has(source.stage)) return { blocked: true };
    return {};
  }
  const at = task.nextAt;
  if (!Number.isFinite(at) || at > now) return {};
  if (c.type === "interval") {
    const newest = at + Math.floor((now - at) / c.every) * c.every;
    return { key: "interval:" + newest, nextAt: newest + c.every };
  }
  if (c.type === "daily") {
    const [day] = dailyClock(c.zone)(now);
    return { key: "daily:" + day, nextAt: nextDaily(c, now, day) };
  }
  return { key: "once:" + at };
}

function createCharacterRuntime({
  store, observe, advanceGoals, getQuota, report, notify, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
  log = () => {},
}) {
  let controller;
  let running = false;
  let asleep = false;
  let timer;
  let timerAt;
  let observation;
  let observationAt = Infinity;
  let quotaAt = Infinity;
  let quota;
  let quotaRead;
  let lastQuotaReadAt = -Infinity;
  let dispatching = false;

  function nativeNotice(key, body) {
    const settings = store.runtimeSettings();
    if (!running || asleep || settings.globalPaused || settings.noticeKeys?.includes(key)) return;
    const minute = new Date(now()).getHours() * 60 + new Date(now()).getMinutes();
    const quiet = settings.quiet;
    if (quiet && (quiet.start < quiet.end
      ? minute >= quiet.start && minute < quiet.end : minute >= quiet.start || minute < quiet.end)) return;
    const recent = (settings.noticeTimes || []).filter(at => now() - at < 5 * MINUTE);
    if (recent.length >= 3) return;
    // Claim before showing. A process crash must never replay a possibly displayed notification.
    store.runtimeSettings({ noticeTimes: [...recent, now()], noticeKeys: [...(settings.noticeKeys || []).slice(-255), key] });
    try { notify?.(body); } catch { log("native notification failed"); }
  }

  function taskChanged(task, previous) {
    if (!running || !task) return;
    if (!task.goalId && task.kind !== "runtime" && task.kind !== "runtime-settings" && task.stage !== previous?.stage
        && ["completed", "failed", "interrupted", "awaiting_approval", "quota_exhausted"].includes(task.stage)) {
      nativeNotice(task.taskId + ":" + task.stage, { type: task.stage, text: task.client || task.title });
    }
    if ((task.kind === "runtime" || task.kind === "goal" || task.watchOnly) && task.error && ["paused", "unknown", "failed", "blocked"].includes(task.stage)) {
      nativeNotice(task.taskId + ":blocked:" + (task.revision || 0), { type: "blocked", text: task.title });
    }
    if (task.kind !== "runtime-settings" && !dispatching) nudge();
  }

  function arm(at) {
    if (!running || asleep || store.runtimeSettings().globalPaused || (timer && timerAt <= at) || !Number.isFinite(at)) return;
    if (timer) clearTimer(timer);
    timerAt = at;
    timer = setTimer(() => { timer = null; void tick().catch(() => log("runtime tick failed")); }, Math.max(0, at - now()));
    timer?.unref?.();
  }

  function nudge({ snapshot = false, delegation = false } = {}) {
    if (snapshot) {
      if (!running || !store.list().some(t => t.kind === "runtime" && t.stage === "waiting" && t.condition.type === "quota_reset")) return;
      quotaAt = Math.min(quotaAt, Math.max(now() + 250, lastQuotaReadAt + 5000));
      arm(quotaAt);
      return;
    }
    if (delegation) observationAt = Math.min(observationAt, now() + 6000);
    arm(now());
  }

  function runLocal(task, event, at) {
    const repeat = ["daily", "interval", "quota_reset"].includes(task.condition.type);
    const count = (task.runCount || 0) + 1;
    const runKey = task.revision + ":" + event.key;
    const exhausted = count >= task.budget.maxRuns;
    const history = (task.history || []).slice(-19);
    const authorization = task.runAuthorization || null;
    const receipt = { at, key: runKey, ...(authorization ? { authorization } : {}) };
    // Claim durably before invoking any notification transport.
    store.update(task.taskId, {
      stage: "running", runCount: count, lastEventKey: event.key,
      nextAt: repeat && !exhausted ? (event.nextAt ?? null) : null,
      history: [...history, { ...receipt, status: "running" }],
    });
    try {
      const text = task.action.type === "report" ? report()
        : [task.action.message, event.note].filter(Boolean).join(" · ");
      store.update(task.taskId, {
        stage: repeat && !exhausted ? "waiting" : "completed", result: text, resultEventKey: runKey,
        history: [...history, { ...receipt, status: "completed", result: text }],
      });
      nativeNotice(task.taskId + ":" + runKey, { type: "scheduled", text });
    } catch {
      store.update(task.taskId, { stage: "failed", error: "Scheduled action failed.",
        history: [...history, { ...receipt, status: "failed" }] });
    }
  }

  async function tick() {
    if (dispatching || !running || asleep || store.runtimeSettings().globalPaused) return;
    dispatching = true;
    const signal = controller.signal;
    let wake = Infinity;
    try {
      const at = now();
      for (const item of store.list().filter(t => t.watchOnly && !t.supervisionStoppedAt && !terminal.has(t.stage))) {
        const watch = store.get(item.taskId);
        if (watch.authorization.expiresAt <= at && !watch.expired) {
          store.update(watch.taskId, { stage: "unknown", expired: true, error: "Observation authorization expired." });
        }
      }
      const tasks = store.list().filter(t => t.kind === "runtime" && t.stage === "waiting").map(t => store.get(t.taskId));
      if (!quotaRead && tasks.some(t => t.condition.type === "quota_reset") && at >= quotaAt) {
        quotaAt = at + MINUTE;
        lastQuotaReadAt = at;
        // The production reader only normalizes a cached main-process snapshot.
        const timeout = AbortSignal.timeout(3000);
        quotaRead = Promise.race([
          Promise.resolve().then(getQuota),
          new Promise(resolve => timeout.addEventListener("abort", () => resolve(null), { once: true })),
        ]).then(data => { if (!signal.aborted) quota = data; }, () => { quota = null; })
          .finally(() => { quotaRead = null; arm(now()); });
      }
      if (signal.aborted) return;
      for (const task of tasks) {
        if (task.condition.type === "quota_reset" && quotaRead && task.authorization.expiresAt > at) continue;
        try {
          if (task.authorization.expiresAt <= at) {
            store.update(task.taskId, { stage: "paused", error: "Authorization expired." });
          } else {
            const event = eventFor(task, at, quota, store.get);
            if (event.blocked) store.update(task.taskId, { stage: "paused", error: "Prerequisite did not complete." });
            else if (event.key) runLocal(task, event, at);
            else if (task.condition.type === "quota_reset" && task.nextAt !== (event.nextAt ?? null)) {
              store.update(task.taskId, { nextAt: event.nextAt ?? null });
            }
          }
        } catch { log("scheduled record failed"); }
      }
      const waiting = store.list().filter(t => t.kind === "runtime" && t.stage === "waiting");
      if (waiting.length) wake = Math.min(wake, at + MINUTE);
      for (const task of waiting) {
        const full = store.get(task.taskId);
        wake = Math.min(wake, task.nextAt ?? Infinity, full.authorization.expiresAt,
          full.condition.type === "quota_reset" ? quotaAt : Infinity);
      }
      if (advanceGoals) wake = Math.min(wake, advanceGoals({ signal }));
      const ongoing = store.pending({ since: at - observationPeriod });
      if (ongoing.length) {
        if (!observation && observationAt <= at) {
          observationAt = Infinity;
          observation = Promise.resolve().then(() => observe({ since: at - observationPeriod, signal }))
            .catch(() => log("agent observation failed")).finally(() => {
              observation = null;
              const pending = store.pending({ since: now() - observationPeriod });
              const recent = pending.some(t => now() - t.sentAt < 2 * MINUTE);
              observationAt = pending.length ? now() + (recent ? 6000 : MINUTE) : Infinity;
              arm(observationAt);
            });
        } else if (!observation && observationAt === Infinity) {
          observationAt = at + 6000;
        }
        if (!observation) wake = Math.min(wake, observationAt);
      }
    } finally {
      dispatching = false;
      arm(wake);
    }
  }

  function suspend() {
    asleep = true;
    quota = null;
    controller?.abort();
    clearTimer(timer);
    timer = null;
  }

  function resume() {
    if (!running) return;
    controller = new AbortController();
    asleep = false;
    observationAt = quotaAt = now();
    nudge();
  }

  function start() {
    if (running) return;
    running = true;
    for (const row of store.list().filter(t => t.kind === "runtime" && t.stage === "running")) {
      store.update(row.taskId, { stage: "unknown", error: "Interrupted after claiming the run. Delivery could not be verified." });
    }
    resume();
  }

  function setPaused(value) {
    store.runtimeSettings({ globalPaused: value });
    if (value) {
      controller?.abort();
      quota = null;
      clearTimer(timer);
      timer = null;
    } else if (!asleep) {
      resume();
    }
  }

  function prepare(input) {
    const spec = scheduleSpec(input, now());
    if (spec.condition.type === "after_task" && !store.get(spec.condition.taskId)) throw new Error("Prerequisite task not found.");
    return spec;
  }

  function saveTask(spec, { taskId, goal, origin, revision } = {}) {
    const at = now();
    const existing = taskId ? store.get(taskId) : null;
    if (taskId && (existing?.kind !== "runtime" || existing.revision !== revision || existing.stage === "running"
        || existing.stage === "cancelled")) throw new Error("This task changed. Review it before modifying.");
    if (!taskId && store.list().filter(t => t.kind === "runtime" && !terminal.has(t.stage)).length >= 64) {
      throw new Error("The Runtime already has 64 open schedules.");
    }
    if (spec.authorization.expiresAt <= at) throw new Error("The approved authorization expired.");
    const dependencyPath = new Set(taskId ? [taskId] : []);
    let dependency = spec.condition.taskId;
    while (dependency) {
      if (dependencyPath.has(dependency)) throw new Error("The prerequisite would create a cycle.");
      dependencyPath.add(dependency);
      dependency = store.get(dependency)?.condition?.taskId;
    }
    const originForTask = existing?.chatOrigin || origin;
    const record = {
      ...spec, chatOrigin: originForTask, request: goal, title: spec.action.message || "Agent work report",
      ...(origin?.approvedVersion ? { runAuthorization: { source: "ongoing_task", planId: origin.planId, version: origin.approvedVersion } } : {}),
      stage: existing?.stage === "paused" ? "paused" : "waiting", runCount: 0,
      nextAt: initialDue(spec.condition, at), revision: (existing?.revision || 0) + 1,
      result: "", resultEventKey: null, error: "", lastEventKey: null,
    };
    if (existing) store.update(taskId, record);
    else taskId = store.append({ ...record, kind: "runtime", taskId: randomUUID(), sentAt: at, history: [] }).taskId;
    nudge();
    return store.get(taskId);
  }

  function control(taskId, command) {
    const task = store.get(taskId);
    if (!task || (task.kind && task.kind !== "runtime") || terminal.has(task.stage)) return false;
    if (task.kind !== "runtime") {
      if (command === "cancel") return store.stop(taskId);
      if (task.supervisionStoppedAt != null) return false;
      if (command === "resume" && (!task.watchPaused || task.expired)) return false;
      store.update(taskId, { watchPaused: command === "pause" });
      nudge({ delegation: true });
      return true;
    }
    if (command === "resume" && (task.stage !== "paused" || task.authorization.expiresAt <= now()
        || task.runCount >= task.budget.maxRuns)) return false;
    const stage = { pause: "paused", resume: "waiting", cancel: "cancelled" }[command];
    if (!stage) return false;
    store.update(taskId, { stage, revision: task.revision + 1, error: "" });
    nudge();
    return true;
  }

  return { start, suspend, resume, stop: () => { running = false; suspend(); },
    setPaused, tick, nudge, taskChanged, prepare, saveTask, control };
}

module.exports = { createCharacterRuntime, nextDaily };
