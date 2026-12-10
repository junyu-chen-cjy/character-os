"use strict";

function timeContext(now = Date.now(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset" });
  function format(at) {
    if (!Number.isFinite(at)) return null;
    const p = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, value]));
    return { utc: new Date(at).toISOString(), local: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`,
      timeZone, offset: p.timeZoneName.replace(/^GMT/, "UTC"), ageMs: now - at };
  }
  return { now: format(now), format };
}

function clockPrompt() {
  const time = timeContext().now;
  return `System time: ${time.local} (${time.timeZone}, ${time.offset}), UTC ${time.utc}. For events use the tool-provided local times and ageMs. A tool's asOf is its observation time.`;
}

function isClockQuestion(text) {
  return /^(?:(?:请问|請問|请告诉我|請告訴我|查询|查詢|please\s*)\s*)?(?:现在|現在|此刻|当前|當前|本地)(?:是|的)?(?:系统|系統|本地)?\s*(?:几点(?:了)?|幾點(?:了)?|时间(?:是多少)?|時間(?:是多少)?)[。？?!！.]*$/iu.test(text.trim())
    || /^(?:what(?:'s| is) (?:the |my )?(?:local |current )?time(?: now)?|what time is it(?: now)?|current local time)[?.!]*$/i.test(text.trim());
}

function requestedEpoch(text) {
  if (!/时间戳|時間戳|epoch|unix|几点|幾點|(?:convert|format).{0,24}time/i.test(text)) return null;
  const values = new Set(text.match(/(?<!\d)\d{13}(?!\d)|(?<!\d)\d{10}(?!\d)/g) || []);
  if (values.size !== 1) return null;
  const [value] = values;
  return Number(value) * (value.length === 10 ? 1000 : 1);
}

module.exports = { timeContext, clockPrompt, isClockQuestion, requestedEpoch };
