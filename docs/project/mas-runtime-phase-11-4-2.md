# Phase 11.4.2 — 自由组织、原生执行与成果交付修正

基于 checkpoint `73881026`，分支 `feature/character-mas-runtime-v1`。

## 1. 真实运行与故障取证（只读检查本机 `studio.sqlite`）

在修改源码前，对 `/Users/cjy/Library/Application Support/Character OS/mas/studio.sqlite` 全部 7 条历史 Run 进行只读核查，重点分析 Phase 11.4.1 后新增的 2 条真实运行记录：

1. **单 DeepSeek 简单问答 Run `0a26ef2c-234d-42db-a9ab-d5876650e03a`**（目标：`探讨一下现在谁是最强的大模型`）
   - 真实持久化状态：`state = completed`, `failure = null`, `round = 3/24`, `respLen = 4,413` 字符。
   - **根因**：后端与 DeepSeek 模型已真实成功产出 4,413 字完整回答并写入 `mas_outputs` / `blackboard`，但前端 `src/architecture-studio/` 从未消费 `snapshot().runSummary`；运行结束后页面停留在空的「团队通信 (0)」面板，Dock「项目成果」仅展示未排版原始 `run.results`，且未在完成时自动呈现结果。
   - 同时发现 `src/mas/api-harness.js:1766` 对空模型响应写入 `"(empty response)"` 占位符，导致明确要求不回答的任务被误判为有正文交付。
2. **六成员 Codex Research Lab Run `1cf36720-f212-40d1-acf9-78dcca40680a`**（目标：`用于测试 什么都不要做`）
   - 真实持久化状态：`state = completed`, `failure = null`, `nativeDispatches = 6`（全部 6 个 Codex 成员完成真实 `codex app-server` 调度）。
   - **根因**：Codex / Antigravity 程序化输出封装在 `mas.v1` JSON (`{ taskId, judgment, messages, request }`) 中，前端与 `buildRunSummary()` 未拆包 `judgment` 字段，导致直接暴露原始协议 JSON。
3. **「当前团队已固定，无法添加角色」**
   - **根因**：`studio-control.js:632` `structureEditable` 在模板/自动项目产生任何一条历史 Run 后立即翻为 `false`；`organization-adapter.js:77-78, 195, 380`、`studio-control.js:288, 316-328, 750` 与 `studio-operations.js:44` 仍保留 `LOCKED_TEMPLATE` 硬拦截。
4. **Project Workspace 关联与非 Git 目录问题**
   - **根因 1**：`studio-control.js:59` `scope = p => p.root || p.id` 导致更改、绑定或解绑 `p.root` 后，`store.history(scope(p))` 与 `view(p, id)` 无法读取原作用域下的历史运行记录与原生会话。
   - **根因 2**：`programmable.js:210-220` 在 `p.root` 指向真实但非 Git 的本地目录时，仍调用 `observeProject(cwd, [])` 执行 `git rev-parse --show-toplevel` 并报错失败。

## 2. Codex 与 Antigravity 原生程序化执行审计

代码级审计 `src/agent-integration/program-codex.js`、`program-process.js`、`program-antigravity.js`、`src/mas/programmable.js`、`src/mas/studio-control.js:1200` 与 `codex-adapter.js:646, 883`：

| 审计维度 | Codex (`program-codex.js`) | Antigravity (`program-antigravity.js`) |
|---|---|---|
| 原生调用接口 | `child_process.spawn(codex, ["app-server"], { stdio: ["pipe","pipe","pipe"], windowsHide: true })`，环境强制 `CI=true`、`BROWSER=false`；标准 JSON-RPC 2.0（`account/read`、`config/read`、`model/list`、`account/rateLimits/read`、`thread/start`、`thread/resume`、`turn/start`、`turn/steer`、`turn/interrupt`、`thread/read`） | `child_process.spawn(antigravity, ["--input-format", "stream-json", "--output-format", "stream-json", "--model", ..., "--effort", ..., "--mode", ..., "--sandbox", ..., "--conversation", id])` |
| UI 操纵 / 模拟键鼠 | **完全不存在**（零 AppleScript、零 AX 点击、零模拟输入） | **完全不存在** |
| 模型 / 推理强度 / cwd 传递 | `thread/start` 与 `turn/start` 显式透传 `model`、`effort`、`cwd`、`developerInstructions`、`outputSchema` | CLI 参数直接传递 `--model`、`--effort` 及进程 `cwd` |
| 原生 Session ID 生命周期 | 由 Codex `thread/start` 返回并经 `store.claimSession` 写入 `mas_native_sessions`，恢复/接续使用 `thread/resume` + `thread/read` | 由 CLI `--conversation` / stream-json 事件返回并持久化至 `mas_native_sessions` |
| 为何可在 Codex App 中查看 | `thread/start` 传递 `ephemeral: false`，线程持久化在 Codex 自身 `~/.codex/` 存储；UI「打开 Codex 会话」通过 `openLocation({ thread })` 打开 `codex://threads/<sessionId>`（保留该能力与人工接管） | 本地会话存储于 Antigravity 自身目录 |
| 客户端 App 关闭时能否独立执行 | **可独立执行**：仅依赖本机 `codex` CLI / `CodexCLI.app` 二进制直接拉起 `codex app-server`，不依赖打开 Codex GUI 窗口 | **可独立执行**：直接拉起 `antigravity` CLI 进程，不依赖 GUI 窗口 |

> 结论：现有程序化原生执行架构已符合独立无界面执行目标，保留「打开 Codex 会话」与人工接管能力，不做无意义重写。

## 3. Phase 11.4.1 残留工程护栏审计（`24` 轮 / `256` 次 / `outputTokens`）

| 护栏 | 源码位置 | 实际作用域与触发行为 | Phase 11.4.2 处理 |
|---|---|---|---|
| `maxRounds: 24`（上限 `MAX_HARNESS_ROUNDS = 64`） | `src/mas/hybrid-organization.js:197`、`studio-control.js:780, 870`、`api-harness.js:34, 1187` | **仅作用于 API Harness 单任务内的多轮工具循环**（普通单轮问答只消耗 1 轮，Codex/Antigravity 原生执行不经此计数）；仅当 API 模型连续工具调用达 24 轮仍未收敛时触发 `MAX_AGENT_ROUNDS`，且支持检查点 `+2` 轮安全续跑。 | 保留为防工具死循环护栏；不充当用户角色预算。 |
| `calls: 256`（领域上限 `500`） | `src/mas/studio-control.js:25, 836`、`hybrid-organization.js:191`、`domain.js:13` | 整个 Run 级模型调用防失控上限，防止多 Agent 无限派发或死循环重试；达上限触发 `MODEL_BUDGET`。 | 保留为工程防失控护栏，不作为普通 6 次人工限制。 |
| `outputTokens: 16384 -> 32768` | `src/mas/studio-control.js:26`、`runtime.js:734`、`api-harness.js:1322`、`context-manager.js:271` | 透传为单次 API 请求 `maxOutputTokens` 上限（`context-manager.js` 自动按模型实际 `capabilities.maxOutputTokens` 取较小值，避免小上限模型越界）；不影响持久化存储（`mas_outputs` 无截断）。 | 提升默认护栏至领域上限 `32768`，避免误截断支持 >16K 单轮输出的模型，同时保持 `providerOutputCap` 安全钳制。 |

## 4. 核心源码改动

1. **彻底解除团队固定限制**：
   - `src/mas/studio-operations.js`：`editableDraft()` 覆盖全部无 standby reserve 的模板项目；`syncMembers()` 同步 `jobs`/`delegations` 并清空 `locks`；`workflow()` 移除 `LOCKED_TEMPLATE`。
   - `src/mas/organization-adapter.js` & `src/mas/studio-control.js`：引入 `assertEditable()`（允许对所有手动、内置模板、自动生成、历史甚至运行中 Hybrid 组织进行版本化变更 `p.version + 1`，历史与在途 Run 快照始终锚定原 `caseId = p.id + ":" + oldVersion`；仅保留非 Hybrid 单任务及规划器忙碌保护）；移除 `propose` / `edit` / `goal` / `start` 中全部 `LOCKED_TEMPLATE`；`snapshot().structureEditable` 保持可编辑；`reserveTool` 缺角色时 fail-closed 返回 `CAPABILITY_CHANGED`。
   - `src/architecture-studio/organization.js`、`library.js`：解除目标输入框 `#goalIn2` 模板只读锁与 12 成员前端旧拦截（对齐后端 16 成员上限）。
2. **修复最终成果交付链路与 Markdown UI**：
   - `src/mas/studio-control.js` `buildRunSummary()`：新增 `extractUserOutput()` 自动解包 `mas.v1` `judgment` 与 `mas.source.v1` `summary`（保留 `outputRaw` 可选查看）；清除 `api-harness.js` 空响应占位符 `"(empty response)"`；显式区分 5 种交付状态 `delivered` / `intentionally-empty`（区分 `explicit-no-answer` 与 `empty-output`）/ `failed`（保留 `partial` 产出与真实 `openIssues`）/ `in-progress` / `missing`；单 Agent 直接交付完整原文（零额外总结调用），多 Agent 优先收敛至终态综合角色并列出全部成员贡献与文件回执；汇总真实 `knownTokens`。
   - `src/architecture-studio/organization.js`、`observer.js`、`studio.js`、`polish.css`：实现 XSS 安全 `renderMarkdown()`（标题、加粗/斜体、行内代码、代码块、引用、列表、长文本）；右侧运行抽屉新增「成果」页签并在运行完成时自动切换呈现；升级「项目成果」全屏弹窗展示交付状态、完整整数指标、全文复制、文件交付与成员产出明细。
3. **完善 Project & Workspace 数据模型与非 Git 执行**：
   - `src/mas/studio-control.js` & `src/mas/store.js`：新增 `workspaceDevice`（`os.hostname()`）与 `previousRoots`，新增 `scopesOf()` / `historyOf()` / `runScope()`，确保重命名、绑定、更换或解除本地目录后 `project.id`、全部历史 Run、组织版本与原生会话完整保留且跨项目零串扰；新增 `action: "workspace"`；`src/architecture-window.js` 新增 `pick-workspace-dir` IPC。
   - `src/mas/programmable.js`：关联真实但非 Git 本地目录时优雅降级为 `{ root: cwd, git: null, files: {}, nonGit: true }`，直接将目录作为 `cwd` 传递给 Codex / Antigravity，不再因 `not a git repository` 失败；保留显式受控源码写的隔离副本与宿主校验边界。
   - `src/architecture-studio/studio.js`：`projectSettings()` 支持行内项目重命名、选择/更换/解除本地目录及执行设备展示。
4. **实现真正的一句话自主执行**：
   - `src/mas/studio-control.js` 新增 `op: "auto-organize"`：根据目标复杂度自动决策（简单目标 → 单 Agent `智能助理`；复杂软件/研究目标 → 三角色协作组织，带真实 `communicates`、`delegates` 与终态综合交付角色），按 Subscription First 自动绑定并提交版本。
   - `src/architecture-studio/studio.js` & `organization.js`：首页新增「一句话开始」按钮，首页或空画布输入目标点击启动后经 `autoLaunch()` 自动完成组织生成并**立即调用 `start({ type: "hybrid" })` 进入运行**（不中途停留在草稿等待二次点击，仅在无订阅且需动用付费 API 或高风险写入时保留真实安全确认）；已配置手动团队仍按指定团队直接运行。同步更新 `design/org-studio/app.js`、`resources.js` 与 `DESIGN.md`。

## 5. 验收与真实厂商验证边界

- **受控自动化测试（115/115 通过）**：
  - `node --test test/mas-organization-adapter.test.js test/mas-hybrid.test.js test/mas-planner.test.js test/mas-production-library.test.js test/settings-models-bundle.test.js test/workbench-window.test.js`：**68/68 通过**（含 Phase 11.4.2 新增专项覆盖：内置团队执行后增删改、历史快照不可变、单 DeepSeek 完整交付、明确不回答 `intentionally-empty`、项目重命名与目录绑定/更换/解绑保留历史、非 Git 目录读取真实文件、`mas.v1` 解包、一句话简单单 Agent / 复杂三角色真实消息交换与执行后编辑、重启 SQLite 恢复）。
  - `node --test test/mas-studio.test.js test/mas-api-harness.test.js test/mas-resource-scheduler.test.js`：**47/47 通过**。
- **隔离真实 Electron 端到端验收（mock keychain + 临时 `HOME`）**：
  - `verify-1142-electron.cjs` 通过并目检 5 张截图：单 DeepSeek Markdown 成果自动呈现与全屏复制、内置模板执行后新增成员无锁死提示、项目设置重命名+关联非 Git 目录与设备显示、明确要求不回答的干净完成态、首页一句话触发三角色自动组队并直接启动完成（真实交换 3 条消息、自动弹出「成果」页签）。
- **真实厂商调用边界（如实说明，不以 mock 替代）**：
  - 本机实机检查发现当前 `ChatGPT.app` / Codex App 正在运行，且本轮未未经授权消费付费 API 或开启 AI Credit overages，因此以下 4 项**真实线上厂商调用**尚未在生产密钥/订阅上实机触发（已在受控适配器与隔离 Electron 全链路验收）：(a) 真实关闭 Codex App 后的线上 `codex app-server` 端到端回合；(b) 真实点击「打开 Codex 会话」唤起 `codex://threads/<id>` 恢复；(c) 真实 DeepSeek 线上 API 再次问答；(d) 真实线上多 Agent 订阅实跑。
