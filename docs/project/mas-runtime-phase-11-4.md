# Phase 11.4 — 通用组织语义与真实可用性修复

- 分支：`feature/character-mas-runtime-v1`
- 基线：`8afe2319`（Phase 11.3.6）
- 回滚基线：`8742845d`

## 1. 真实故障根因与修复位置

通过只读核查用户本机 `studio.sqlite` 失败运行记录与隔离性能采样，逐一定位以下真实根因并修复：

| 真实故障现象 | 根因定位 | 修复位置 |
|---|---|---|
| 单成员 DeepSeek 普通问答（`3158e231`、`b105cb51`）模型已成功返回（`2,245` / `2,441` 字），却立即报 `MODEL_ERROR` | `src/mas/api-harness.js` `autoPublishResult` 与 `src/mas/domain.js` `publish()` 将最终输出上限硬写为 `1600` 字符，触发 `INVALID_TEXT` 并被归类为 `MODEL_ERROR` | `src/mas/domain.js`（上限提升至 `16000`）、`src/mas/api-harness.js`（安全截断防越界） |
| 预置角色切换至 Codex / Antigravity 失败并提示 `INVALID_REQUEST` | `production-presets.js` 全部 18 个预置角色默认 `card.native = "block"`，切换外部客户端时触发 `HARD_REQUIREMENT:disableNativeSubagents`；`src/architecture-window.js` 错误码正则不匹配冒号将其降级为 `INVALID_REQUEST` | `src/mas/organization-adapter.js`（`withAI()` 对外部客户端置 `native: "provider"`）、`src/architecture-window.js`（错误码白名单支持冒号） |
| 普通问答/分析任务报「请通过读取文件授权一个项目内的文件」（`FILE_SCOPE`） | `production-library.js` `readiness()`、`hybrid-organization.js` `plan()`、`studio-control.js` `start()` 与 `programmable.js` `dispatch()` 四处将无 `p.root` 的外部或读权限任务强绑文件目录 | `src/mas/production-library.js`、`src/mas/hybrid-organization.js`、`src/mas/studio-control.js`、`src/mas/programmable.js`（无本地目录的外部任务使用独立只读临时目录并在 `finally` 清理） |
| 单成员组织报 `INVALID_ORGANIZATION` | `hybrid-organization.js` 强制 `q.jobs.length < 2` 且 `studio-control.js` 未给无 `p.design` 的手动画布生成默认 `jobs` 与 `criteria` | `src/mas/hybrid-organization.js`（允许 `>= 1` 执行成员、解除强制上下层约束）、`src/mas/studio-control.js`（通用手动组织按 `roles` + `delegates/owns` 合成任务图，不把 `communicates` 变成阻塞依赖） |
| 编辑角色/模型/权限时随机卡顿与保存后首次启动报 `VERSION_CONFLICT` | `organization-adapter.js` 模型目录冷启动/过期同步阻塞 CLI 探测；`snapshot()` 重复读取 profiles；`studio.js` `launch()` 未等待在途 `member-change`/`goal` 保存且重复弹确认框 | `src/mas/organization-adapter.js`（SWR 异步刷新缓存 + 后台 `warmModels()` + `nonBlocking` 超时保护）、`src/mas/studio-control.js`（`snapshotProfilesCache`）、`src/architecture-studio/member.js`（`reqGen` 竞态隔离与防连点锁）、`src/architecture-studio/studio.js`（`launch()` 先等在途提交、自动落盘草稿与目标、显式预算内直启免重复弹窗） |
| 模板加载后增删成员被 `REBUILD_REQUIRED` 锁死 | `studio-operations.js` `syncMembers()` 设置 `p.production.needsRebuild = true` 并阻断 `prepare` / `start` | `src/mas/studio-operations.js`、`src/mas/organization-adapter.js`、`src/mas/studio-control.js`、`src/architecture-studio/organization.js`（画布草稿自由增删改且不修改原始内置模板） |
| 连线粗糙直线且缺少三关系选择 | `viewport.js` 拖拽使用直线且未区分三关系 | `src/architecture-studio/viewport.js`（平滑三次贝塞尔拖拽曲线 + `.node.target` 高亮）、`src/architecture-studio/studio.js` + `src/mas/studio-control.js`（`delegates` / `communicates` / `owns` 三关系弹窗、修改类型、删除、DAG 环检测与 `MANAGED_DENIED`） |

## 2. 性能采样对比（12 历史项目 + 6 成员软件工厂草稿，模拟 600ms CLI 探测）

采样脚本：`bench-114.cjs`（`node:perf_hooks` + `monitorEventLoopDelay`）：

| 指标 | 修复前（BEFORE） | 修复后（AFTER） | 说明 |
|---|---:|---:|---|
| `snapshot()` 均值 / 峰值 | `11.55 ms` / `12.98 ms` | `10.59 ms` / `13.02 ms` | 消除每次快照 4 次冗余 profile 读取 |
| 首次打开模型列表 | `606.58 ms`（阻塞） | `0.82 ms`（后台预热 + SWR） | 真实 macOS CLI 探测从 3–15s 降至毫秒级非阻塞 |
| 热缓存模型列表 | `0.29 ms` | `0.27 ms` | 内存命中 |
| 切换 Codex 并保存 | `607.52 ms`（且报 `HARD_REQUIREMENT` 失败） | `11.16 ms`（成功） | 无报错、无主进程阻塞 |
| 切换 Antigravity 并保存 | 报 `HARD_REQUIREMENT` 失败 | `5.79 ms`（成功） | `sourceWrite` 保持关闭，plan/sandbox 写拒止不变 |
| 连续 8 次快速切换+原子保存均值 | 竞态 / 阻塞 | `4.86 ms` | 循环切换 API / Codex / Antigravity / Auto + 读文件开关 |
| 无限挂起 CLI 探测恢复 | 长时间阻塞 | `6,006 ms` 限时返回空列表 | 不再挂死 UI 或事件循环 |
| 事件循环 P99 延迟 | `11.48 ms` | `11.10 ms` | 主线程保持流畅 |

## 3. 通用组织模型、权限重设计与兼容策略

- **权限与执行资源分离**：所有角色检查器（创建、编辑、角色库详情、只读）彻底移除「动用 API 额度」胶囊，仅保留 4 项用户能力：`读取文件`、`编辑文件`、`运行命令`、`联网`。显式选择 `API` 在内部记录资源意图（仍受项目预算、成员预算与全局安全策略约束）；选择 `Codex` / `Antigravity` 清除 `spend` 意图且不出现“动用 API 额度暂不支持”；`自动` 模式继续严格遵循 Subscription First，不未经授权消耗付费 API。
- **Antigravity 写保护复核**：`withAI()` 切换至 Antigravity 时显式置 `sourceWrite: false, proposePatch: false`；`src/agent-integration/program-antigravity.js` 在未授权写源码时仍以 `--mode plan --sandbox` 显式拒绝 `write_file(*)` 与 `command(*)`。
- **文件能力与本地目录解耦**：支持无本地目录（`root: null`）的普通问答/研究任务与可选关联本地目录的开发/审计任务；开关 `读取文件` 均不强弹文件选择器，关闭后不遗留非法文件绑定。
- **三层架构解耦**：从角色定义、角色库与检查器高级设置中移除强制「所属层级」选择；保留三层视图作为可选布局与既有三层模板兼容，历史项目数据无需破坏性迁移。
- **项目成果数据契约**：`src/mas/studio-control.js` 新增 `buildRunSummary(p, live, run)`，随 `snapshot().runSummary` 返回真实最终回答、单/多成员模式标记、各成员真实贡献与任务状态、执行耗时/Token/调用统计、产物清单、部分完成标志（`partial`）及真实未决问题（`openIssues`），绝不伪造结论或成员贡献。

## 4. 项目成果与最终团队汇报原型

- 新增独立成果面板原型：[design/org-studio/results.js](../../design/org-studio/results.js)（配套样式在 [design/org-studio/pages.css](../../design/org-studio/pages.css)），统一沿用 Organization Studio / 遥测中心视觉语言，明确标注「演示数据 / Demo data」。
- 覆盖三种真实产品形态并可一键切换预览：
  - 多 Agent 完整交付：`http://127.0.0.1:4195/?demo=results`
  - 单 Agent 直接回答（不强制新增汇报角色）：`http://127.0.0.1:4195/?demo=results-single`
  - 失败/中断部分成果（深浅双主题）：`http://127.0.0.1:4195/?demo=results-failed&theme=dark`
- 正式应用完整成果页迁移等待用户评审上述原型后展开。

## 5. 验收与限制

- **受控自动化测试**：
  - `mas-organization-adapter` + `mas-planner` + `mas-hybrid` + `settings-models-bundle` + `workbench-window`：60/60 通过（含单成员 >2200 字 DeepSeek 任务、非文件读写开关、SWR 缓存、预置角色 AI 切换、三关系 CRUD + 环检测/`MANAGED_DENIED`、`runSummary` 完整与失败契约、正式源码零 mock keychain 守卫）。
  - `mas-hybrid` + `mas-studio` + `mas-api-harness`：51/51 通过。
- **隔离真实 Electron 交互验收**（启用测试专用 `enableTestMockKeychain(app)` + 临时 `HOME`，零触碰真实钥匙串）：
  - 验证新建角色提交前零节点、仅 4 项用户权限、无强制层级、反复切换 Codex/Antigravity/API、开关读文件零文件对话框、首次点击启动无重复弹窗直达完成（2,814 字完整保留）、加载软件工厂模板后自由新增成员、平滑三次贝塞尔连线拖拽 + `.node.target` 高亮 + 三关系弹窗创建 `communicates` 曲线边，零控制台错误。
  - 实拍 6 张正式应用 + 原型成果面板截图并逐张视觉核查（同步修复失败态摘要文本回退）。
- **真实厂商模型调用状态**：本轮遵守未授权不触发付费 API、不开启 AI Credit overages 的约束，全部自动化与 Electron 验收均使用受控响应完成；真实线上厂商模型运行验收尚未执行，待用户在授权额度内实机验证。

## 6. 正式部署记录

- 命令：`npm run deploy:mac`
- 签名身份：`Character OS Local Development`（`6CD2596CC0D6A6989A634057A007F427EED6FE60`），macOS designated requirement 未变更
- CDHash：`d816d9f4574bca2f9e37508e1d53e49652e3a7b1`
- Helpers 验签：4 / 4 通过
- 运行状态：PID `47289`，`http://127.0.0.1:23333/state` -> HTTP `200`
- 用户数据完整性：`chat/model.json` 与 `chat/history.json` SHA-256 部署前后一致

