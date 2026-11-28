"use strict";

// Uses the normal /usage document and Chrome's own logged-in session.
// No cookies API, private RPC, response-header changes, or chat pages.
//
// Non-intrusive multi-tier reading strategy:
//  1. Lightweight local policy check (`GET /quota/gemini-browser`) — zero tabs touched.
//  2. Zero-tab authenticated GET `fetch(USAGE_URL, { credentials: "include" })`:
//     immediately detects `accounts.google.com` auth redirects and parses SSR usage
//     text if present — zero tabs opened or closed.
//  3. Reuse an already-open `gemini.google.com/usage` tab (reading or quietly reloading
//     it only when inactive) — zero tab bar churn.
//  4. If a real browser render is required (CSR SPA + X-Frame-Options: DENY) and policy
//     allows new tabs (`syncMode !== "paused"` && `allowNewTab !== false`), prefer an
//     already-minimized or non-focused Chrome window so the user's active Chrome tab bar
//     does not flash, falling back to an inactive tab at the far right only if no other
//     window exists.
const USAGE_URL = "https://gemini.google.com/usage";
const PERIODIC_ALARM = "quota";
const RETRY_ALARM = "quota-retry";
const CHECK_PERIOD_MINUTES = 2;
const BASE_RETRY_MINUTES = 2;
const MAX_RETRY_MINUTES = 30;
const MIN_SYNC_INTERVAL_MS = 60_000;
const FALLBACK_IDLE_INTERVAL_MS = 10 * 60_000;

let pending;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const UPDATED_RE = /(?:刚刚更新|剛剛更新|\d+\s*(?:分钟|分鐘|小时|小時)前更新|Updated\s+(?:just now|\d+\s+(?:minutes?|hours?)\s+ago))/i;

async function extractUsage() {
  const list = document.querySelector('[aria-label="用量周期"], [aria-label="用量週期"], [aria-label="Usage periods"], [aria-label="Usage windows"]');
  if (!list) return null;
  const parent = list.parentElement;
  const updated = [...parent.querySelectorAll('*')].filter(el => !el.children.length)
    .map(el => el.textContent.trim()).find(text => /^(?:刚刚更新|剛剛更新|\d+\s*(?:分钟|分鐘|小时|小時)前更新|Updated\s+(?:just now|\d+\s+(?:minutes?|hours?)\s+ago))$/i.test(text));
  return updated ? { text: list.innerText.slice(0, 3000), updated } : null;
}

function extractUsageFromHtml(html) {
  if (typeof html !== "string" || !html) return null;
  const plain = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const updatedMatch = UPDATED_RE.exec(plain);
  if (!updatedMatch) return null;
  const anchor = /(?:当前用量|目前用量|Current (?:usage|limit)|每周限额|每週限額|Weekly limit)/i.exec(plain);
  if (!anchor) return null;
  const snippet = plain.slice(Math.max(0, anchor.index - 40), anchor.index + 2400);
  if (!/\d{1,3}(?:\.\d+)?\s*%/.test(snippet)) return null;
  return { text: snippet, updated: updatedMatch[0].trim() };
}

function parseUpdatedAgeMinutes(updated) {
  if (typeof updated !== "string") return Infinity;
  if (/^(?:刚刚更新|剛剛更新|Updated just now)$/i.test(updated.trim())) return 0;
  const m = /(\d+)\s*(分钟|分鐘|小时|小時|minutes?|hours?)/i.exec(updated);
  if (!m) return Infinity;
  return Number(m[1]) * (/小时|小時|hour/i.test(m[2]) ? 60 : 1);
}

async function probeUsageViaFetch() {
  try {
    const response = await fetch(USAGE_URL, {
      method: "GET",
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (response.url && /accounts\.google\.com/i.test(response.url)) {
      return { authNeeded: true, report: null };
    }
    if (!response.ok) return { authNeeded: false, report: null };
    const html = await response.text();
    const report = extractUsageFromHtml(html);
    return { authNeeded: false, report };
  } catch {
    return { authNeeded: false, report: null };
  }
}

async function getCandidatePorts() {
  const saved = await chrome.storage.local.get("port");
  return [...new Set([saved.port, ...Array.from({ length: 20 }, (_, i) => 23333 + i)].filter(Boolean))];
}

// Lightweight local check — zero browser tabs touched.
async function fetchRefreshPolicy() {
  const ports = await getCandidatePorts();
  for (const port of ports) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/quota/gemini-browser`, {
        method: "GET",
        headers: { "X-Character-Quota": "1" },
        signal: AbortSignal.timeout(1200),
      });
      if (response.ok && response.headers.get("X-Character-Quota") === "1") {
        await chrome.storage.local.set({ port });
        return await response.json();
      }
    } catch { /* Try next local port */ }
  }
  return null;
}

async function deliver(report) {
  const ports = await getCandidatePorts();
  for (const port of ports) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/quota/gemini-browser`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Character-Quota": "1" },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok && response.headers.get("X-Character-Quota") === "1") {
        await chrome.storage.local.set({ port });
        return true;
      }
    } catch { /* Try the app's next supported port. */ }
  }
  return false;
}

async function findExistingUsageTab() {
  try {
    const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/usage*" });
    return Array.isArray(tabs) && tabs.length ? tabs[0] : null;
  } catch {
    return null;
  }
}

async function pickLeastIntrusiveWindow() {
  try {
    if (!chrome.windows || typeof chrome.windows.getAll !== "function") return null;
    const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
    if (!Array.isArray(windows) || !windows.length) return null;
    const minimized = windows.find(w => w.state === "minimized");
    if (minimized) return { windowId: minimized.id, strategy: "background-window-tab" };
    const unfocused = windows.find(w => !w.focused);
    if (unfocused) return { windowId: unfocused.id, strategy: "background-window-tab" };
    return { windowId: windows[0].id, strategy: "active-window-tab" };
  } catch {
    return null;
  }
}

async function sync({ force = false } = {}) {
  const stored = await chrome.storage.local.get(["lastSyncAttemptAt", "lastOkAt", "failureCount"]);
  const now = Date.now();
  if (!force && stored.lastSyncAttemptAt && now - stored.lastSyncAttemptAt < MIN_SYNC_INTERVAL_MS) {
    return;
  }

  let policy = null;
  if (!force) {
    policy = await fetchRefreshPolicy();
    if (policy) {
      if (policy.syncMode === "paused") {
        await chrome.storage.local.set({ status: "paused", strategy: "skipped-paused", syncMode: "paused", checkedAt: now });
        await chrome.action.setBadgeText({ text: "" });
        return;
      }
      if (!policy.shouldRefresh) return;
    } else if (stored.lastOkAt && now - stored.lastOkAt < FALLBACK_IDLE_INTERVAL_MS) {
      // Character OS not reachable: fall back conservatively to 10-minute cadence.
      return;
    }
  } else {
    policy = await fetchRefreshPolicy();
  }

  const syncMode = policy?.syncMode || "auto";
  const allowNewTab = force || policy?.allowNewTab !== false;
  await chrome.storage.local.set({ lastSyncAttemptAt: Date.now(), syncMode });

  // Tier 1: Zero-tab authenticated GET probe (detects auth redirect or SSR usage cleanly).
  const fetchProbe = await probeUsageViaFetch();
  if (fetchProbe.authNeeded) {
    await chrome.storage.local.set({ status: "auth-required", strategy: "fetch-auth-check", syncMode, checkedAt: Date.now(), failureCount: 0 });
    await chrome.action.setBadgeText({ text: "!" });
    await chrome.alarms.clear(RETRY_ALARM);
    return;
  }
  if (fetchProbe.report) {
    const delivered = await deliver({ ...fetchProbe.report, observedAt: Date.now() });
    if (delivered) {
      await chrome.storage.local.set({ status: "ok", strategy: "fetch-ssr", syncMode, checkedAt: Date.now(), lastOkAt: Date.now(), failureCount: 0 });
      await chrome.action.setBadgeText({ text: "" });
      await chrome.alarms.clear(RETRY_ALARM);
      return;
    }
  }

  let createdTab = null;
  let targetTab = await findExistingUsageTab();
  let strategy = targetTab ? "existing-tab" : "none";

  try {
    if (!targetTab) {
      if (!allowNewTab) {
        await chrome.storage.local.set({
          status: "waiting-existing-tab",
          strategy: "skipped-no-existing-tab",
          syncMode,
          checkedAt: Date.now(),
        });
        await chrome.action.setBadgeText({ text: "" });
        return;
      }
      const winChoice = await pickLeastIntrusiveWindow();
      strategy = winChoice?.strategy || "active-window-tab";
      createdTab = await chrome.tabs.create({
        url: USAGE_URL,
        active: false,
        ...(winChoice?.windowId ? { windowId: winChoice.windowId } : {}),
        index: 9999,
      });
      targetTab = createdTab;
    }

    let report = null;
    let authNeeded = false;
    let reloadedExisting = false;
    const desiredMinutes = Math.max(2, Math.round((policy?.desiredIntervalMs || FALLBACK_IDLE_INTERVAL_MS) / 60_000));
    const maxAttempts = createdTab ? 28 : 8;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await wait(createdTab ? 500 : 350);
      const current = await chrome.tabs.get(targetTab.id).catch(() => null);
      if (!current) break;
      if (current.url && /accounts\.google\.com/i.test(current.url)) {
        authNeeded = true;
        break;
      }
      if (!current.url || new URL(current.url).origin !== "https://gemini.google.com"
          || new URL(current.url).pathname !== "/usage") continue;
      const results = await chrome.scripting.executeScript({ target: { tabId: targetTab.id }, func: extractUsage }).catch(() => null);
      const candidate = results?.[0]?.result;
      if (candidate) {
        const ageMin = parseUpdatedAgeMinutes(candidate.updated);
        if (!createdTab && !reloadedExisting && !current.active && (force || ageMin >= desiredMinutes)) {
          reloadedExisting = true;
          await chrome.tabs.reload(targetTab.id).catch(() => {});
          await wait(1200);
          continue;
        }
        report = candidate;
        break;
      }
    }

    const delivered = report ? await deliver({ ...report, observedAt: Date.now() }) : false;
    const status = delivered ? "ok" : authNeeded ? "auth-required" : "unavailable";
    const nextFailures = delivered || authNeeded ? 0 : (Number(stored.failureCount) || 0) + 1;
    await chrome.storage.local.set({
      status,
      strategy,
      syncMode,
      checkedAt: Date.now(),
      failureCount: nextFailures,
      ...(delivered ? { lastOkAt: Date.now() } : {}),
    });
    await chrome.action.setBadgeText({ text: delivered ? "" : "!" });
    if (delivered || authNeeded) {
      await chrome.alarms.clear(RETRY_ALARM);
    } else {
      const backoffMinutes = Math.min(MAX_RETRY_MINUTES, BASE_RETRY_MINUTES * Math.pow(2, Math.max(0, nextFailures - 1)));
      chrome.alarms.create(RETRY_ALARM, { delayInMinutes: backoffMinutes });
    }
  } finally {
    if (createdTab) {
      // Leave the tab if the user navigated to it or started signing in.
      const current = await chrome.tabs.get(createdTab.id).catch(() => null);
      if (current && !current.active && current.url?.startsWith(USAGE_URL)) {
        await chrome.tabs.remove(createdTab.id).catch(() => {});
      }
    }
  }
}

function poll(options = {}) {
  pending ??= sync(options).catch(async () => {
    await chrome.action.setBadgeText({ text: "!" }).catch(() => {});
    chrome.alarms.create(RETRY_ALARM, { delayInMinutes: BASE_RETRY_MINUTES * 2 });
  }).finally(() => { pending = null; });
  return pending;
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get(PERIODIC_ALARM);
  if (!existing || existing.periodInMinutes !== CHECK_PERIOD_MINUTES) {
    chrome.alarms.create(PERIODIC_ALARM, { periodInMinutes: CHECK_PERIOD_MINUTES, delayInMinutes: 1 });
  }
}

function start() {
  chrome.alarms.create(PERIODIC_ALARM, { periodInMinutes: CHECK_PERIOD_MINUTES, delayInMinutes: 1 });
  void poll();
}

void ensureAlarm();

chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === PERIODIC_ALARM || alarm.name === RETRY_ALARM) {
    void ensureAlarm();
    void poll();
  }
});
chrome.action.onClicked.addListener(() => { void poll({ force: true }); });
