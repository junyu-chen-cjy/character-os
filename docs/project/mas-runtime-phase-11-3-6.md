# Phase 11.3.6 · 角色配置统一、权限交互简化与真实运行修复

基于 `061ca56c`，分支 `feature/character-mas-runtime-v1`（回滚基线保持 `8742845d`）。本轮同步修复正式前端角色配置抽象、权限交互、三层诊断、遥测完整数值，以及导致真实混合组织频繁报 `MAX_AGENT_ROUNDS` 与 `INVALID_REQUEST` 的后端执行问题。

## 1. 真实运行失败专项根因与修复

只读排查本机真实 `studio.sqlite` 中 2026/12/22 02:41:55（`64fbf6cd`）及后续共 5 次混合组织失败记录，确认两个确切根因：

1. **`MAX_AGENT_ROUNDS` 全员级联失败根因**：
   - `src/mas/production-presets.js` 为兼容旧 6 次项目上限，给所有预置模板槽位设置了 `calls: 1`；
   - `src/mas/hybrid-organization.js` 直接将 `job.calls`（`1`）写入了 `allocation.calls` 与 `harness.maxRounds`（`1`）；
   - 同时 `src/mas/api-harness.js` 默认启用 `enableHarnessActions: true`，向模型暴露 `mas_working_memory` 等运行时工具。模型（如 DeepSeek）在第 1 轮调用 `mas_working_memory` 成功后，进入第 2 轮即命中 `round (1) >= maxRounds (1)`，立即报 `MAX_AGENT_ROUNDS` 并触发下游全部依赖任务 `DEPENDENCY_FAILED`。
   - **修复**：
     - `src/mas/hybrid-organization.js` / `src/mas/studio-control.js`：将 API Harness 轮次与模板 `calls: 1` 解耦，API 任务默认分配不少于 4 轮有界推理与调用额度（`Math.max(job.calls || 4, 4)`、`Math.max(j.calls || 0, j.units * 4)`）；
     - `src/mas/resource-scheduler.js` / `src/mas/production-library.js` / `src/mas/organization-adapter.js`：项目 `apiCalls` 默认值提高至 `18`、可配置上限提高至 `64`（仍保持显式项目预算上限，不取消安全限制）；
     - `src/mas/api-harness.js`：引入**末轮工具守卫（Final-Round Tool Guard）**——在最后允许的一轮（且无未满足 `requireTools` 时）不再附带可选工具 schema，并注入末轮综合提示，避免模型在最后一轮继续调工具导致死锁；
     - `src/mas/api-harness.js` + `src/mas/studio-control.js`：对未产生未确认副作用/写操作的 `MAX_AGENT_ROUNDS` 失败运行，新增有界检查点安全接续（`recoverHarness(id, { allowMaxRoundsExtension: true })`：+2 轮且不超过 `MAX_HARNESS_ROUNDS`，同步解阻尚未执行过的下游 `DEPENDENCY_FAILED` 任务，不重跑已完成任务）。

2. **切换至 Antigravity 报 `INVALID_REQUEST` 根因**：
   - `src/mas/organization-adapter.js` `withAI()` 切换执行方式时硬编码 `readOnly: true`，而 Antigravity CLI 合同要求 `readOnly: false`，导致 `compile()` 抛出 `HARD_REQUIREMENT:readOnly`；由于错误码含冒号 `:`，`src/architecture-window.js` 将其降级为通用 `INVALID_REQUEST`。
   - **修复**：`withAI()` 按厂商真实能力设置 `readOnly: provider !== "antigravity"`。

## 2. 模型与推理强度分离与真实映射

- 新增 `src/mas/model-effort-catalog.js`：
  - 将底层以模型 ID 后缀区分思考档位的厂商目录（如 Antigravity CLI 返回的 `gemini-4-neon-low/medium/high/xhigh`）按基础模型去重分组为单个用户可见模型（`gemini-4-neon` + `efforts: ["low","medium","high","xhigh"]` + `effortModelMap`），绝不合并真正不同的模型版本（如 `gemini-4-neon` 与 `gemini-4-carbon` 保持独立）。
  - 提交与执行时通过 `resolveUnderlyingModel()` 精确还原为底层真实 CLI 模型 ID（如 `gemini-4-neon-high`）与 `effort` 参数，与 `program-antigravity.js` 的 `--model` / `init.model` 校验完全一致。
  - `organization-adapter.js` 将 `member-models` / `library-models` 探测缓存 TTL 提升至 `60s`，减少重复昂贵 CLI 探测（`prepare()` 与手动重试仍强制刷新）。

## 3. 统一角色配置检查器、简化五项权限与三层诊断

- **统一 9 步配置层级**（`src/architecture-studio/member.js`、`library.js`、`studio.js`、`polish.css`）：
  - 创建角色、编辑角色、角色库详情与运行中只读详情统一按以下顺序呈现：`使用的 AI` → `模型选择器` → `离散横向推理强度滑条（不支持时隐藏）` → `角色名称` → `角色职责` → `可折叠完整 Prompt` → `五项用户权限` → `折叠高级设置` → `创建角色 / 保存修改`。
  - 高级设置仅保留子代理开关、角色预算上限、汇报对象及分层视图下的所属层级，彻底移除模型、推理强度与内部工程术语。
- **简化五项权限交互**（`src/architecture-window.js`、`src/mas/organization-adapter.js`、`member.js`、`library.js`）：
  - 显式选择 `API` 默认开启 `动用 API 额度`（用户可手动关闭），不提高项目预算、不绕过费用限制、不触发付费调用；`自动` 模式不默认开启付费额度。
  - 移除 `architecture-window.js` 中 `member-change` 拦截 `read` 权限强弹系统文件选择器的逻辑；角色级 `读取文件` / `编辑文件` 作为能力权限提交，具体目录、文件范围与副作用继续由项目授权与 Runtime 执行期治理把关。
  - 移除修改 `动用 API 额度` 或预算时的逐项二次弹窗，全部随 `创建角色` / `保存修改` 一次性原子提交。
- **三层人类可读诊断**（`src/architecture-studio/observer.js`、`organization.js`）：
  - 第 1 层顶部失败条 → 第 2 层结构化人类诊断（发生了什么、基于真实运行记录的确定性原因、各成员任务完成/失败/阻断列表、进度保留说明与真实安全操作如「继续执行 (+2 轮)」）→ 第 3 层默认折叠的技术详情（原始错误码、事件与 JSON）。
- **遥测完整数值**（`src/architecture-studio/telemetry-center.js`、`pages.css`、`design/org-studio/telemetry.js`）：
  - `Token 总量`、`请求数`、`Token 构成` 明细与悬浮提示统一以带千位分隔符的完整整数显示（如 `2,467,055,686`）；图表纵轴刻度保持 `K / M / B` 紧凑格式；同步更新 `design/org-studio/DESIGN.md`。

## 4. 验收记录

- **定向单元测试（55/55 全部通过）**：
  - `test/mas-organization-adapter.test.js`（10/10，含 Phase 11.3.6 模型/推理去重映射、API 默认 spend & 无文件选择器、Supervisor 预置模板首轮 `mas_working_memory` 顺利完结及 `MAX_AGENT_ROUNDS` 检查点安全接续）
  - `test/mas-planner.test.js`（13/13）
  - `test/settings-models-bundle.test.js`（6/6，含正式源码零 mock keychain 守卫）
  - `test/workbench-window.test.js`（2/2）
  - `test/mas-api-harness.test.js`（8/8）
  - `test/mas-studio.test.js`（16/16）
- **真实隔离 Electron 验收（mock keychain + 临时 `HOME`，零控制台报错，零付费调用，零文件选择器弹窗）**：
  - 实测 Antigravity 去重显示 `gemini-4-neon` / `gemini-4-carbon` 与 4 档离散横向滑条；API 非推理模型自动隐藏滑条、推理模型展示 3 档滑条；API 默认开启 `动用 API 额度` 且不改变项目预算；开启 `读取文件` 零 `showOpenDialog` 弹窗；角色库详情统一 9 步顺序；遥测完整显示 `2,467,055,686` 与 `18,492`；实跑 `MAX_AGENT_ROUNDS` 失败后默认展示人类可读三层诊断（原始 JSON 折叠），点击「继续执行 (+2 轮)」在深色英文环境下顺利跑通至 `Done`。

## 5. 仍未解决的后端能力边界

- 单成员独立重试与运行期自由修改任务图（非既有受控演化路径）仍留待后续阶段；
- 通用 API Agent 的终端执行、联网与工作区写入能力仍受限于当前 Harness 范围，暂不支持的能力继续在前端明确标注「暂不支持」并由执行期权限治理阻断。
