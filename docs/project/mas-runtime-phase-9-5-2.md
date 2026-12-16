# Phase 9.5.2 · 真实混合组织软件生产验收与 Phase 9 封版

基于 `5401dcca`，分支 `feature/character-mas-runtime-v1`。本阶段以集成与真实验收为主，在单个正式 Character OS Hybrid Organization Runtime 运行中贯通三层职责、跨 Driver 协作、局部资源中断与无依赖分支并行、自动跨 Provider 工程接管、真实多文件代码生产、客观独立审计、自主返工、确定性复验与最终交付。

- 脱敏真实运行记录：[trace.json](mas-phase-9-5-2/trace.json)
- 交付软件源码与入口：[final/src/main.mjs](mas-phase-9-5-2/final/src/main.mjs)、[final/app.mjs](mas-phase-9-5-2/final/app.mjs)、[final/acceptance.json](mas-phase-9-5-2/final/acceptance.json)
- 离线验收与复现脚本：[scripts/verify-hybrid-production.cjs](../../scripts/verify-hybrid-production.cjs)（`node scripts/verify-hybrid-production.cjs --replay`）
- 自动化定向测试：[test/mas-hybrid-production.test.js](../../test/mas-hybrid-production.test.js)

## 1. 验收边界声明

本轮真实运行由以下四类能力组合完成，彼此严格区分，不将受控执行器或确定性工具混称为全真实模型：

| 类别 | 参与角色 / 能力 | 实际配置与执行事实 |
| --- | --- | --- |
| **真实订阅执行** | `Initial Developer (Antigravity)`、`Successor Developer (Codex)` | 真实 Antigravity CLI 订阅（`gemini-4-neon-low`，`low`，1 回合）与真实 Codex App Server 订阅（`gpt-6.3-astra`，`low`，2 回合），使用各自供应商原生编程工具在隔离副本中真实创建和修改 ES 模块。零额外 AI Credits。 |
| **受控本地 HTTP 模型服务** | `Overall Coordinator`（L1）、`Engineering Planner`（L2）、`Spec & Baseline Verifier`（L2）、`Independent Quality Auditor`（L2） | 回环地址 `127.0.0.1` 的受控本地 OpenAI 兼容 HTTP 服务，经由正式 API Harness、Context Manager、Tool Governance 与 SQLite 账本执行，累计 6 次模型调用，**0 次付费外部 API 调用**。 |
| **确定性工具与验证器** | `Independent Test Verifier`（L3）、`source_verify`、`file_digest`、`app.mjs` CLI/HTTP 检查 | 零模型调用。`source_verify` 在隔离 `node --permission` 进程内运行 `node-esm.v1` 模块链接与全部验收样例；`file_digest` 校验真实磁盘文件 SHA-256；`app.mjs` 实测 CLI 持久化与本地 Web UI（含 XSS 转义）。 |
| **明确记录的故障注入** | `POOL-INJ-1`、`DEFECT-INJ-1` | `POOL-INJ-1` 在 Stage 1 验证安装后的安全回合边界对 `antigravity-gemini` 注入 `POOL_EMPTY`（不耗尽真实额度）；`DEFECT-INJ-1` 在 Stage 2 任务指令中明确注入按字母序排列优先级的缺陷，用于触发独立客观审计与自主返工。 |

## 2. 最小运行时集成补齐

为将 Phase 9.4 的多文件工程保护与 Phase 9.5.1 的混合组织调度无缝桥接（不重开 Phase 9.4，不扩大工程合同范围），本轮仅做了最小必要集成：

1. **混合组织工程分支（`kind: "source"`）**：`src/mas/hybrid-organization.js` 支持在获批计划中声明多文件源码工程节点（可附带 `continuation` 续接阶段），并在 `src/mas/source-workspace.js` 中通过 `authorizeHybrid` 对同组工程角色及接替者校验相同的模块路径、基线提交和 `acceptance.json`；`src/mas/assignment.js` 仅在 `run.mode === "hybrid"` 且经授权时开放 `scopedWrite`（`purpose: "source"`），既有 `run.organization` 保持 fail-closed。
2. **跨 Provider 源码接管与隔离新会话**：`hybrid-organization.js` 的 `transfer()` 在安全边界将待派发的工程任务与上游已核验写入回执打包进 `character-os.handoff.v1`（`src/mas/handoff.js`），移交给获准接替者。完成一次源码工程写入后，Runtime 释放该已完结的 `nativeSession`（历史记录保留在 `run.nativeSessions`），确保同角色后续返工回合重新申请全新隔离会话和干净工作副本。
3. **内置只读确定性验证工具 `source_verify`**：`src/mas/source-acceptance.js` 新增非抛出诊断方法 `check(sources, tests, stage)`；`src/mas/capability-registry.js` 注册内置只读工具 `source_verify`（受项目 `allowed` 与角色授权文件双重约束），并支持混合组织中的纯工具分支（`kind: "tool"`，零模型调用）。
4. **基于客观证据的自主返工**：当 `hybrid-organization.js` 中带 `audit` 声明的独立审计分支完成且 SQLite 账本内存在**已提交、目标一致且 `passed === false`** 的 `source_verify` 回执时，Runtime 在同一运行内自动生成并派发：
   - 返工源码任务（`<stage> · Rework #N`，携带客观失败样例的预期/实测摘要与定向 `task-request` 消息），
   - 独立确定性复验任务（`Independent Test Verifier · Re-Verify #N`，`kind: "tool"`），
   - 同步更新 L1 `Overall Coordinator` 的 `dependsOn` 指向复验任务，受 `maxReworks` 硬上限约束；没有客观失败工具回执时不得仅凭模型文字触发返工。
5. **可观测性投影**：`src/mas/resource-scheduler.js` 将混合组织的各工程阶段写入、返工轮次与交接摘要统一投影到 `visible.engineering`，供 Architecture Live 与 Workspace 资源面板直接渲染，与 SQLite 账本保持单一真相源。

## 3. 混合组织拓扑与 14 步真实生产闭环

目标软件为独立 Git 验收项目 **TaskDesk**（本地任务管理器：任务数据模型、CRUD 与状态流转、JSON 持久化与读写恢复、关键词/状态/标签/优先级筛选与排序汇总、HTML 与纯文本视图渲染、可执行 CLI 与本地 HTTP 交互界面）。

| 层级 | 角色 | Driver / Provider | 权限与工具边界 | 实际职责 |
| --- | --- | --- | --- | --- |
| L1 | `Overall Coordinator` | API (`controlled-local-http`) | 非写文件；`file_digest`, `source_verify` | 接收项目目标，依赖全部上游与最终复验完成后汇总交付证据 |
| L2 | `Engineering Planner` | API (`controlled-local-http`) | 非写文件；`source_verify` | 拆解 Stage 1 / Stage 2 任务边界、依赖与验收要求 |
| L2 | `Spec & Baseline Verifier` | API (`controlled-local-http`) | `readOnly: true`；`file_digest` | 无依赖同级分支，在开发池受控中断期间独立核对 `acceptance.json` 基线摘要 |
| L2 | `Independent Quality Auditor` | API (`controlled-local-http`) | `readOnly: true`；`file_digest`, `source_verify` | 独立检查 Stage 2 真实磁盘产物，以 `source_verify(stage=2)` 产出客观缺陷证据 |
| L3 | `Initial Developer (Antigravity)` | Programmable (`antigravity` · `gemini-4-neon-low`) | `sourceWrite: true`（限 `src/*.mjs`） | 真实制作 Stage 1：`src/model.mjs`、`src/store.mjs`、`src/main.mjs` |
| L3 | `Successor Developer (Codex)` | Programmable (`codex` · `gpt-6.3-astra`) | `sourceWrite: true`（限 `src/*.mjs`，候补席位） | 自动接管 Stage 2（创建 `src/query.mjs`、`src/ui.mjs`，更新 `src/main.mjs`）并在返工回合修复 `src/query.mjs` |
| L3 | `Independent Test Verifier` | 本地确定性工具 (`character`) | `readOnly: true`；`source_verify` | 返工落盘后零 LLM 调用重跑 `node-esm.v1` 全部 9 组构建与验收样例 |

### 实际因果记录（单次运行 `runHash: 1c89105abc100f0f`，总耗时 ~2 分 40 秒）

1. **规划与基线**：`Engineering Planner` 完成任务拆解与验收条件发布。
2. **Stage 1 真实制作（Antigravity）**：真实 Antigravity 低档订阅 1 回合（74.4s）在隔离副本修改 `src/model.mjs`、`src/main.mjs` 并新建 `src/store.mjs`；宿主 `node-esm.v1` 链接 3 个模块、通过全部 **4/4 Stage 1 样例**并原子安装至工作区（`sourceHash: 52f58dd8...`）。
3. **安全边界中断与同级分支不阻塞**：在 Stage 1 验证安装后触发 `POOL-INJ-1`（`antigravity-gemini` 池 `POOL_EMPTY`）。无依赖的同级分支 `Spec & Baseline Verifier` 立即独立运行并完成基线 `file_digest` 核验（`...62569` → `...62747`），局部故障未阻塞组织推进。
4. **自动交接与跨 Provider 接管**：Runtime 自动打包 `character-os.handoff.v1`（`packetSha256: a52ddd981a7ef6145bbce5e91f4544ed38c702d7ec2580cd2eb8e816741666db`，`auto: true`，`reason: POOL_EMPTY`），经策略与权限兼容检查自动移交给候补 `Successor Developer (Codex)`。
5. **Stage 2 真实续写（Codex 第 1 回合）**：真实 Codex 低档订阅（56.7s，全新会话 `sessionHash: 5c2a34a4...`）基于 Antigravity 已落盘的 3 个模块新建 `src/query.mjs`、`src/ui.mjs` 并更新 `src/main.mjs`（含文档化故障注入 `DEFECT-INJ-1`），宿主链接 5 个模块并通过全部 4/4 Stage 1 回归（`sourceHash: eb91da76...`）。
6. **独立客观审计**：`Independent Quality Auditor` 以只读身份调用 `file_digest` 与 `source_verify(stage=2)`，客观捕获 **Case 6 失败**（`priority` 排序将 `t1 (low)` 排在 `t3 (medium)` 之前）。
7. **自主返工（Codex 第 2 回合）**：Runtime 依据已提交失败回执动态派发 `TaskDesk Stage 2 · Query & UI · Rework #1`（携带 Case 6 客观预期/实测摘要）。真实 Codex 低档订阅使用**全新独立会话**（`sessionHash: 1841c787...` ≠ `5c2a34a4...`，26.1s）仅精准修改 `src/query.mjs`，宿主链接 5 个模块并通过全部 **9/9 Stage 1+2 样例**（`sourceHash: 1ecb9032...`）。
8. **确定性复验与最终收口**：`Independent Test Verifier · Re-Verify #1` 零模型调用重跑磁盘实测 **9/9 通过**，随后 `Overall Coordinator` 解除依赖等待并记录 `organization.receipted`、`run.finished`（`state: "completed"`）。
9. **运行外独立核验与可运行软件验证**：
   - 16 组未见独立输入（held-out）全部 **16/16 通过**；
   - 实际可运行软件 [final/app.mjs](mas-phase-9-5-2/final/app.mjs) 通过 CLI 添加/列表/切换状态、JSON 文件真实持久化（3 条任务）及本地 HTTP 交互页面（`GET /?sort=priority`、`POST /api/action` 与 HTML XSS 转义）验证；
   - 隔离 Electron（`CHARACTER_HYBRID_PROOF=... ./node_modules/.bin/electron scripts/verify-workbench-electron.cjs`）加载真实运行完成的 `studio.sqlite`，核验正式 Architecture Live 与 Workspace 资源面板展示所有角色、Rework #1、Re-Verify #1、交接包 SHA-256、文件变更与 9/9 测试证据，零报错通过。

---

## 4. Phase 9 整体验收总结与封版结论

| 子阶段 | 核心交付 | 验收证据与边界 |
| --- | --- | --- |
| **Phase 9.1** 统一主工作台 | Chat / Workspace / Architecture / Memory / Settings 五模块统一窗口、按需独立弹出/收回、共享状态与双语/深浅色 | 隔离 Electron 五模块验收 + 正式签名 Mac App 部署 |
| **Phase 9.2** 额度感知与资源调度 | `src/mas/resource-scheduler.js` 共享额度池、并发槽位、显式替代顺序与付费 API 护栏 | 真实本地缓存只读核对 + 受控故障切换与恢复测试 |
| **Phase 9.3** 持久执行与原会话接续 | `src/mas/durable-execution.js` SQLite 事务快照、暂停压过自动唤醒、中断后回执对账（禁止盲重发） | 真实 Codex 原线程中断重启续跑 + 受控崩溃/未知回执测试 |
| **Phase 9.4** 跨执行者交接与工程写入 | `handoff.js`、`takeover.js`、`source-workspace.js`、`source-acceptance.js`：SHA-256 交接包、单文件 SQL 与多文件 `src/*.mjs` 隔离副本构建/测试/原子安装与崩溃恢复 | 真实 Antigravity ↔ Codex 跨 Provider 交接（只读、SQL、多文件源码三轮实测）+ 离线 `--replay`（已于 `9c3c289a` 封版） |
| **Phase 9.5.1** 混合组织运行与治理 | `src/mas/hybrid-organization.js` 三层职责、委派树与依赖 DAG 分离、工作区/Provider 并发锁、同级通信、局部交接与分支暂停 | 17 项受控治理测试 + 隔离 Electron 验收 |
| **Phase 9.5.2** 真实混合组织软件生产验收 | 混合组织桥接多文件工程写入、`source_verify` 确定性审计工具、客观失败触发自主返工与复验，单次运行交付可运行软件 TaskDesk | **真实 Antigravity (1) + Codex (2) 生产** + 受控本地 HTTP 协调/审计 (0 付费调用) + 确定性工具 (9/9 + 16/16 + CLI/HTTP UI) + 全量 **224/224** `test/mas-*.test.js` 通过 + 隔离 Electron 真实 SQLite UI 一致性通过 |

### 尚未支持的能力（保留在后续路线，不伪装为已上线）

- **通用多语言/大仓库工程合同**：当前多文件源码工程仍沿用 Phase 9.4 合同（可信本地项目、最多 8 个 `src/` 直属 ES 模块、固定 `node-esm.v1` 构建与测试入口），不执行任意第三方仓库脚本。
- **桌面 Native Driver 工程写接管与强制进程沙箱**：桌面原生客户端（如 Antigravity 桌面版 / Codex 桌面版）的自动多文件写接管、对任意外部进程的工作区强制 OS 锁以及 Gemini CLI 的强制只读保证尚未具备，均保持 fail-closed 或需显式授权。
- **自适应组织生成（Adaptive Architecture）**：当前混合组织拓扑仍由获批计划固定（仅允许基于客观审计失败生成有界返工/复验节点及获准候补接管），不自动从一句自然语言动态生成任意新组织。
- **全真实付费模型闭环与 ChatGPT 官方 OAuth 订阅推理**：本轮协调/规划/审计角色为控制成本使用本地受控 HTTP 模型服务；官方 ChatGPT 订阅推理仍缺独立应用 OAuth 授权。
- **远程多设备 / 手机端 / VPS 自治执行**：属于后续阶段，不在 Phase 9 范围。

### 封版判定

**Phase 9 满足封版条件。** 混合多智能体运行时从统一桌面工作台、共享资源池调度、SQLite 持久执行与副作用幂等、跨 Provider 工程交接保护到多角色软件生产、客观审计与自主返工已全部在正式 Runtime 与正式前端内闭环验证，全量 224 项 MAS 定向测试与离线可复现验证均通过，且用户既有数据与付费边界完好无损。Phase 9.4 维持原封版状态；Phase 10 尚未启动。
