"use strict";

const MarkdownIt = require("markdown-it");

const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable("image");
markdown.validateLink = url => /^(?:https?:\/\/|mailto:)/i.test(url);
const defaultLink = markdown.renderer.rules.link_open;
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet("rel", "noopener noreferrer");
  tokens[index].attrSet("target", "_blank");
  return defaultLink?.(tokens, index, options, env, self) || self.renderToken(tokens, index, options);
};

function node(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (value == null || value === false) continue;
    if (key === "className") element.className = value;
    else if (typeof value === "function") element.addEventListener(key, value);
    else if (key in element && !key.includes("-")) element[key] = value;
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat(Infinity).filter(child => child != null && child !== false));
  return element;
}

const row = (...children) => node("div", { className: "row" }, ...children);
const card = (...children) => node("section", { className: "card" }, ...children);
const muted = text => node("p", { className: "muted" }, text);
const button = (text, click, variant = "", disabled = false) =>
  node("button", { type: "button", className: "button " + variant, click, disabled }, text);
const label = (text, control) => node("label", {}, text, control);
const title = text => node("h2", { className: "section-title" }, text);
const formatTime = value => {
  const date = new Date(value || NaN);
  return Number.isFinite(+date) ? date.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "未知";
};

function picker(items, selected, name) {
  const select = node("select", { "aria-label": name });
  for (const [value, text] of items) select.append(node("option", { value }, text));
  select.value = selected ?? items[0]?.[0] ?? "";
  return select;
}

function prose(text, raw = false) {
  const container = node("div", { className: "markdown" });
  if (raw) container.textContent = text;
  else container.innerHTML = markdown.render(text);
  return container;
}

const stateLabels = {
  available: "可用", idle: "空闲", online: "在线", running: "执行中", running_task: "执行中", completed: "已完成",
  queued: "已入队", awaiting_approval: "等待批准", started: "已开始", failed: "失败", paused: "已暂停",
  waiting: "等待中", blocked: "受阻", cancelled: "已取消", revoked: "已撤销", quota_exhausted: "额度不足",
  unconfirmed: "等待原生证据", resumable: "可恢复", interrupted: "已中断", locating: "定位会话", offline: "离线",
  reply_observed: "已观察回复", pending: "等待中", done: "已完成", error: "失败", stopped: "已停止",
};
const statusText = value => stateLabels[value] || value || "未知";

module.exports = { node, row, card, muted, button, label, title, formatTime, picker, prose, statusText };
