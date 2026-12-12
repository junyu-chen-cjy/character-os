"use strict";

// Localized display metadata for Character Network / Core API client scopes.
// Underlying scope IDs, wire contracts, and authorization boundaries remain unchanged.
const SCOPE_META = Object.freeze({
  read: Object.freeze({
    id: "read",
    name: "状态与聊天读取",
    short: "基础读取",
    description: "查看设备在线状态、聊天记录、Agent 状态、项目进度、额度与统计。",
  }),
  chat: Object.freeze({
    id: "chat",
    name: "对话与会话模型",
    short: "对话消息",
    description: "新建或继续聊天、停止生成、切换当前会话模型，以及修改最新一轮普通对话。",
  }),
  prepare: Object.freeze({
    id: "prepare",
    name: "准备项目与委托",
    short: "准备项目",
    description: "提交后台自主项目或 Agent 委托草稿并生成待确认的授权卡（不会直接执行）。",
  }),
  approve: Object.freeze({
    id: "approve",
    name: "批准或拒绝执行",
    short: "执行审批",
    description: "对已核验的后台项目或委托授权卡作出批准、拒绝决定。",
  }),
  control: Object.freeze({
    id: "control",
    name: "项目运行控制",
    short: "项目控制",
    description: "暂停、恢复或取消正在运行的自主项目，或停止任务监督。",
  }),
  memory: Object.freeze({
    id: "memory",
    name: "共享记忆管理",
    short: "共享记忆",
    description: "检索、新增、编辑或删除允许远程访问的记忆，或将其设为仅 Mac 可见。",
  }),
  reports: Object.freeze({
    id: "reports",
    name: "工作与项目报告",
    short: "工作报告",
    description: "读取已完成项目、Agent 委托任务的工作报告及聊天中的任务回执正文。",
  }),
  preferences: Object.freeze({
    id: "preferences",
    name: "全局默认模型设置",
    short: "默认模型",
    description: "更改 Mac 上 Character OS 新建会话共享的全局默认模型。",
  }),
  artifacts: Object.freeze({
    id: "artifacts",
    name: "已核验交付物下载",
    short: "交付文件",
    description: "下载已完成项目中列入批准清单且未变更的交付文件（上限 2 MiB）。",
  }),
});

const ORDERED_SCOPES = Object.freeze([
  "read", "chat", "prepare", "approve", "control", "memory", "reports", "preferences", "artifacts",
]);

function describeScope(scope) {
  if (Object.hasOwn(SCOPE_META, scope)) return SCOPE_META[scope];
  const raw = String(scope || "").trim() || "unknown";
  return { id: raw, name: raw, short: raw, description: "自定义或新版客户端权限范围。" };
}

function scopeName(scope, compact = false) {
  const info = describeScope(scope);
  return compact ? info.short : info.name;
}

module.exports = { SCOPE_META, ORDERED_SCOPES, describeScope, scopeName };
