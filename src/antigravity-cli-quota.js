"use strict";

const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const run = promisify(execFile);
const SOURCE = "antigravity-cli-usage";

function findAntigravityBinary({
  existsSync = fs.existsSync,
  env = process.env,
  homeDir = os.homedir(),
  platform = process.platform,
} = {}) {
  const defaultPath = path.join(homeDir, ".gemini/bin/agy");
  const candidates = [];
  if (typeof env.AGY_BIN === "string" && env.AGY_BIN.trim()) {
    candidates.push(env.AGY_BIN.trim());
  }
  candidates.push(defaultPath);
  if (platform === "darwin") {
    candidates.push("/opt/homebrew/bin/agy", "/usr/local/bin/agy");
  }
  candidates.push(path.join(homeDir, ".local", "bin", "agy"));
  const sep = platform === "win32" ? ";" : ":";
  for (const dir of String(env.PATH || "").split(sep)) {
    if (dir) candidates.push(path.join(dir, platform === "win32" ? "agy.exe" : "agy"));
  }
  for (const candidate of candidates) {
    try {
      if (candidate && existsSync(candidate)) return candidate;
    } catch {}
  }
  return defaultPath;
}

function normalizeCliGroup(input) {
  const { normalizeQuotaBucket } = require("../hooks/quota-bucket");
  if (!input || typeof input !== "object" || Object.keys(input).length > 128) return null;
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!/^group\d+_\d+$/.test(key) || typeof value?.groupLabel !== "string") continue;
    const bucket = normalizeQuotaBucket(value);
    if (bucket) out[key] = { ...bucket, groupLabel: value.groupLabel.slice(0, 100),
      bucketLabel: String(value.bucketLabel || "").slice(0, 100), disabled: value.disabled === true };
  }
  return Object.keys(out).length ? out : null;
}

// Group/bucket mapping follows Mimir's AntigravityProvider.swift (MIT).
// See THIRD_PARTY_QUOTA.md. Never read the CLI's authentication files.
function parseCliUsage(payload, capturedAt = Date.now()) {
  if (payload?.status !== "SUCCESS" || payload.command?.name !== "usage") return null;
  const groups = payload.command.data?.groups;
  if (!Array.isArray(groups) || groups.length > 32) return null;
  const result = {};
  for (const [index, group] of groups.entries()) {
    const groupName = group?.display_name ?? group?.name;
    if (typeof groupName !== "string" || !Array.isArray(group.buckets)) continue;
    for (const [bucketIndex, bucket] of group.buckets.entries()) {
      const fraction = bucket?.remaining_fraction ?? bucket?.remaining?.remaining_fraction;
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      const id = bucket.bucket_id ?? bucket.id ?? "";
      const name = bucket.display_name ?? bucket.name ?? id;
      const window = String(bucket.window ?? "").trim().toLowerCase();
      const descriptor = `${id} ${name}`;
      const windowMinutes = /weekly|7d/.test(window) || /weekly|7d/i.test(descriptor) ? 10080
        : /^(5h|five.hour)$/.test(window) || /5h|five[ -]hour/i.test(descriptor) ? 300 : undefined;
      const resetAt = Date.parse(bucket.reset_time);
      const value = {
        usedPercent: 100 - fraction * 100, capturedAt,
        groupLabel: groupName.slice(0, 100), bucketLabel: String(name).slice(0, 100),
        disabled: bucket.disabled === true,
      };
      if (windowMinutes) value.windowMinutes = windowMinutes;
      if (Number.isFinite(resetAt) && resetAt > capturedAt) value.resetAt = resetAt;
      const key = `group${index}_${bucketIndex}`;
      result[key] = value;
    }
  }
  return Object.keys(result).length ? result : null;
}

function classifyCliError(error) {
  const code = error?.code;
  const stderr = String(error?.stderr || "");
  const stdout = String(error?.stdout || "");
  const combined = `${error?.message || ""} ${stderr} ${stdout}`;
  if (code === "ENOENT") return "cli-unavailable";
  if (error?.killed || code === "ETIMEDOUT" || /timed?\s*out/i.test(combined)) return "timeout";
  if (/unauth|not\s+logged\s+in|sign\s*in|login|expired.*token|401|403|auth/i.test(combined)) return "auth-required";
  if (/enotfound|econnrefused|econnreset|enetunreach|offline|dns|network|fetch failed/i.test(combined)) return "network-error";
  return "cli-unavailable";
}

function createCliQuotaRefresh({ publish, execute = run, now = Date.now, minIntervalMs = 0 }) {
  let pending;
  let nextAttempt = 0;
  let lastResult = { status: "waiting" };
  return function refresh(options = {}) {
    if (pending) return pending;
    const force = options && options.force === true;
    if (!force && minIntervalMs > 0 && now() < nextAttempt) return Promise.resolve(lastResult);
    pending = (async () => {
      try {
        const binaryPath = findAntigravityBinary();
        const { stdout } = await execute(binaryPath,
          ["-p", "/usage", "--output-format", "json", "--print-timeout", "30s"], {
            timeout: 40000, maxBuffer: 512 * 1024, windowsHide: true,
            env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true", CI: "true", BROWSER: "false" },
          });
        let parsed;
        try { parsed = JSON.parse(stdout); } catch {
          return (lastResult = { status: "unrecognized" });
        }
        const capturedAt = now();
        const group = parseCliUsage(parsed, capturedAt);
        if (!group) {
          const msg = String(parsed?.error || parsed?.message || "");
          if (/auth|login|unauth|sign.?in/i.test(msg)) {
            return (lastResult = { status: "auth-required" });
          }
          return (lastResult = { status: "unrecognized" });
        }
        publish(group);
        if (minIntervalMs > 0) nextAttempt = now() + minIntervalMs;
        return (lastResult = { status: "ok", capturedAt });
      } catch (err) {
        return (lastResult = { status: classifyCliError(err) });
      }
    })().finally(() => { pending = null; });
    return pending;
  };
}
module.exports = { SOURCE, findAntigravityBinary, parseCliUsage, createCliQuotaRefresh, normalizeCliGroup, classifyCliError };
