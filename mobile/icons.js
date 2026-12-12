"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null && v !== false) el.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child) el.appendChild(child);
  }
  return el;
}

function baseIcon(size, children, className = "") {
  return svgEl("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.6",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    ...(className ? { class: className } : {}),
  }, ...children);
}

const ICONS = {
  chev: (s = 16) => baseIcon(s, [svgEl("path", { d: "m9.5 6 6 6-6 6" })]),
  sun: (s = 20) => baseIcon(s, [
    svgEl("circle", { cx: 12, cy: 12, r: 4 }),
    svgEl("path", { d: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" }),
  ]),
  moon: (s = 20) => baseIcon(s, [
    svgEl("path", { d: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" }),
  ]),
  refresh: (s = 20) => baseIcon(s, [
    svgEl("path", { d: "M20 11a8 8 0 0 0-14.3-4.5L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.3 4.5l1.7-2M20 20v-4.5h-4.5" }),
  ]),
  plus: (s = 18) => baseIcon(s, [
    svgEl("path", { d: "M12 5v14M5 12h14" }),
  ]),
  close: (s = 16) => baseIcon(s, [
    svgEl("path", { d: "m6 6 12 12M18 6 6 18" }),
  ]),
  check: (s = 11) => baseIcon(s, [
    svgEl("path", { d: "m5 12.5 4.5 4.5L19 7.5" }),
  ]),
  info: (s = 15) => baseIcon(s, [
    svgEl("circle", { cx: 12, cy: 12, r: 9 }),
    svgEl("path", { d: "M12 11v5M12 7.8v.2" }),
  ]),
  menu: (s = 20) => baseIcon(s, [
    svgEl("path", { d: "M4 7h16M4 12h16M4 17h11" }),
  ]),
  chat: (s = 22) => baseIcon(s, [
    svgEl("path", { d: "M5 5h14a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 16h-7l-4.5 3.5V16H5a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 5 5Z" }),
  ]),
  workspace: (s = 22) => baseIcon(s, [
    svgEl("rect", { x: 4, y: 4, width: 7, height: 9, rx: 1.8 }),
    svgEl("rect", { x: 13, y: 4, width: 7, height: 5, rx: 1.8 }),
    svgEl("rect", { x: 13, y: 11, width: 7, height: 9, rx: 1.8 }),
    svgEl("rect", { x: 4, y: 15, width: 7, height: 5, rx: 1.8 }),
  ]),
  memory: (s = 22) => baseIcon(s, [
    svgEl("path", { d: "m12 4 8 4.2-8 4.2L4 8.2 12 4Z" }),
    svgEl("path", { d: "m4 12.2 8 4.2 8-4.2M4 16.2l8 4.2 8-4.2" }),
  ]),
  settings: (s = 22) => baseIcon(s, [
    svgEl("path", { d: "M4 7h9M17 7h3M4 17h3M11 17h9" }),
    svgEl("circle", { cx: 15, cy: 7, r: 2 }),
    svgEl("circle", { cx: 9, cy: 17, r: 2 }),
  ]),
};

function icon(name, size) {
  return ICONS[name] ? ICONS[name](size) : baseIcon(size || 20, []);
}

function sparkline(series, variant = "") {
  if (!Array.isArray(series) || series.length < 3 || series.some(v => !Number.isFinite(v))) return null;
  const w = 100;
  const h = 26;
  const max = Math.max(...series);
  const min = Math.min(...series);
  const span = max - min || 1;
  const pts = series.map((v, i) => [
    (i / (series.length - 1)) * w,
    h - 3 - ((v - min) / span) * (h - 6),
  ]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  return svgEl("svg", {
    class: ("ws-spark " + variant).trim(),
    viewBox: `0 0 ${w} ${h}`,
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  },
    svgEl("path", { class: "area", d: `${line} L${w} ${h} L0 ${h}Z` }),
    svgEl("path", { d: line, "vector-effect": "non-scaling-stroke" }),
  );
}

module.exports = { icon, sparkline, svgEl };
