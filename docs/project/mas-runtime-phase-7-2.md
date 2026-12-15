# Phase 7.2 · Mature API Agent Harness

从 `99951e7f`（Phase 7.1 统一模型能力注册表与推理档位控制）接续，沿用 `feature/character-mas-runtime-v1`。本阶段将 MAS 中的 API Driver 从单次模型调用深化为完整的自主智能体运行环境（**Mature API Agent Harness**），直接复用既有 `src/mas/` SQLite 事件账本、Organization、Society、Message Bus、Blackboard、Task Graph、Native/Programmable Provider 与 Phase 7.1 `Model Capability Registry`，零平行运行时。普通 Chat Studio 与伴随聊天保持原有单智能体行为不变。

---

## 1. 成熟框架评估与机制取舍

结合当前 Node.js 24 + Electron 41 + `node:sqlite`（CommonJS，AGPL-3.0-only）技术栈，核实并评估了三类主流框架／官方 SDK：

| 框架 / SDK | 核实版本与许可证 | 关键可借鉴机制 | 采纳 / 拒绝决策 |
| --- | --- | --- | --- |
| **LangGraph.js** (`@langchain/langgraph`) | `v1.x`，MIT | 超步级持久化检查点（Superstep Checkpointing）、Pending Writes 副作用安全恢复、Human-in-the-Loop 中断与恢复 | **采纳核心机制，拒绝引入依赖包**：不引入庞大的 LangChain 运行时与平行 `StateGraph`，直接在既有 `mas_runs` / `mas_events` SQLite 事务账本上实现模型轮次与逐工具调用的前置／后置超步检查点 |
| **OpenAI Agents SDK** (`@openai/agents`) | `v0.22.x–0.23.x`，MIT | 可序列化 `RunState` 循环、JSON Schema 工具护栏、显式委派边界、最大轮次与死循环防卫 | **采纳核心机制，拒绝直接绑定 SDK**：该 SDK 以 Responses API 线性会话为中心，缺乏本地 SQLite 副作用栅栏及跨 Native/Programmable 任务图协同；采纳其结构化循环护栏与动作分类思想 |
| **Microsoft Agent Framework**（AutoGen + Semantic Kernel 统一继任框架） | MIT（Python / .NET 为主） | `WorkflowCheckpoint` 状态快照、工作记忆／上下文分层 Provider、拓扑版本隔离 | **采纳架构分层思想，不引入跨语言运行时**：借鉴其将执行器状态、消息投递、拓扑版本与分层记忆显式解耦的设计，落地为 `working-memory.js` 与 `context-manager.js` |

---

## 2. 核心模块与架构合同

### 2.1 Mature 14-Step API Agent Loop（[api-harness.js](../../src/mas/api-harness.js)）

在 `createMasRuntime` 同一任务图与调度器内支持多轮自主循环（通过任务 `harness: true | config` 或内置 `api-harness` recipe 启用）：

1. 接收结构化任务（`task.assignment`、目标、约束、验收标准与局部预算）。
2. 构建隔离的角色上下文（`ContextManager` + `WorkingMemory`）。
3. 按角色锁定的配置版本调用实际绑定模型（流式 SSE / JSON + 工具定义）。
4. 解析流式输出、`tool_calls`、协议续接字段（如 DeepSeek 工具轮 `reasoning_content`）与完成提案。
5. 校验工具注册状态、角色 `ToolBinding`、`readOnly` 策略、JSON Schema 参数及预算余量。
6. 执行获准工具（同轮无副作用工具并行执行，有副作用工具逐项前置落盘栅栏后串行执行）。
7. 工具完成后立即在 SQLite 提交回执检查点（早于下一轮模型请求）。
8. 将结构化工具回执注入下一轮模型上下文继续规划。
9. 通过受控内置动作 `mas_send_message` 及收件箱收发跨角色消息。
10. 在 `allowManagedSubagents` 与权限上限内通过 `mas_spawn_subagent` / `mas_delegate_task` 创建或委派子任务。
11. 存在未决子任务或待批工具时自动进入 `awaiting-subtasks` / `awaiting-approval`，**立即释放并发槽位与执行协程**；子任务（含 Native / Programmable 回执）结算后由 `reconcile` 自动唤醒续接。
12. 消费子任务真实产出与审计缺陷，按需通过 `replaceTaskId` 派发返工任务。
13. 显式进入 `completed`、`awaiting-subtasks`、`awaiting-approval`、`blocked`、`failed` 或 `cancelled`。
14. 执行客观验收门禁（`requireTools`、`requireEvidence`、`verificationPolicy.independent`、确定性 `verifier` 与 `outputSchema`）。

**五类状态严格分离**（记录于 `task.harness.ledger`）：
- `modelIntents`：模型自述或请求的工具意图（显式标记 `selfReported: true`）。
- `approvedActions`：通过权限、Schema、副作用去重与预算门禁的动作。
- `executedActions`：实际下发执行的工具与运行时动作。
- `observedResults`：真实工具输出摘要与子任务结算证据。
- `verification`：最终客观验收结果（区分 `verified`、`evidence-backed`、`model-self-reported` 与 `rejected`，**严禁仅凭模型自述标记为已验证完成**）。

### 2.2 Role-Level Context Manager（[context-manager.js](../../src/mas/context-manager.js)）

- **12 类上下文显式分区**：系统规则、核心身份与职责、当前结构化任务、私有工作上下文、收件箱、获准读取的 Blackboard、证据引用、工具定义、工具调用历史、已完成子任务、当前计划与组织决策、有效权限／约束／验收标准。
- **能力感知预算**：读取 Phase 7.1 `Model Capability Registry` 的 `contextWindow` 与 `maxOutputTokens`，预留输出预算与协议安全余量。
- **多阶段确定性裁剪与可选预算内摘要**：
  1. 清理失效／被替代的 Blackboard 条目（`current === false`）。
  2. 将历史大体积工具输出与共享条目替换为紧凑 `digest + preview` 证据引用。
  3. 以「单轮 `assistant.tool_calls` + 全部对应 `role: "tool"` 结果」为不可拆分的**原子轮次组**进行结构化压缩，确保绝不产生孤立 `tool` 消息，并保留活跃轮次 DeepSeek `reasoning_content` 续接合法性。
  4. 仅在显式配置 `compactionMode: "model-assisted"` 且角色与运行预算充足时才允许发起模型辅助摘要，其实测调用次数与 Token 计入 `compactionCost` 与总账本，**零隐藏额外模型调用**。
- **6 项压缩不变量（`pinnedState`）**：原始任务目标、当前有效权限、未完成依赖、关键事实与已验证证据引用、已执行工具及副作用账本、验收条件始终以结构化 JSON 保留，绝不只存在于自然语言摘要中。

### 2.3 五层隔离 Working Memory（[working-memory.js](../../src/mas/working-memory.js)）

严格区分并隔离：
1. `agentPrivate`：实例私有工作记忆（严格绑定 `agentId`，其他角色与非授权视图不可见，实例回收时自动擦除）。
2. `taskWorking`：当前任务计划、假设、待核验项与轮次笔记。
3. `projectShared`：当前有效且获准读取的 Blackboard 共享条目与交付物。
4. `organizationEvidence`：组织级决策、审计结论与已验证证据链。
5. `userLongTerm`：仅当角色显式声明 `memoryPolicy.longTerm === "read"` 时，以**只读方式**按需检索既有 `src/memory/core.js`；**临时 MAS 角色的中间讨论、草稿和失败尝试绝不自动写入或污染用户长期记忆**。

### 2.4 多轮工具调用与副作用治理（[tool-governance.js](../../src/mas/tool-governance.js)）

- 支持工具级 JSON Schema 严格校验（拒绝未声明字段、原型污染键、类型／范围／枚举越界）与未注册命令拦截（`UNREGISTERED_TOOL`）。
- **四级副作用分类**：
  - `read-only`：只读工具，同轮可安全并行，崩溃可安全重跑，`permissionPolicy.readOnly: true` 角色仅允许绑定此类工具。
  - `idempotent`：幂等可重复工具，同轮可并行，恢复可安全重试。
  - `side-effecting`：有外部副作用且不可盲目重复的工具；执行前写入 SQLite `dispatched` 栅栏，完成后立即持久化回执，同任务重复相同参数自动去重复用已提交回执（`tool.deduplicated`）。
  - `approval-required`：需宿主／用户显式批准的工具；未获批前挂起为 `awaiting-approval`，经 `architecture.approveToolCall` 决策后恢复执行或向模型回传拒绝结果。

### 2.5 角色级模型绑定（[configured-model.js](../../src/mas/configured-model.js)）

- `createConfiguredModelCatalog` 与 `resolveRoleModelSelection` 复用 Phase 7.1 `Model Capability Registry`：
  - 未指定 `driver.profileId / model` 的 API 角色自动继承项目默认模型，可单独覆盖角色级 `driver.effort`。
  - 显式声明 `profileId / model / effort` 的 API 角色独立绑定已配置模型与不同 Provider，拥有独立 `resourceBudget`。
  - 每次运行创建与角色绑定时锁定精确配置指纹与能力摘要（`run.pinnedModels`）。
  - **零隐式模型切换**：任一模型遇到认证失败（401/403）、额度耗尽（429）或服务端故障，绝不擅自切换到项目默认模型或其他收费模型。
- Architecture 业务接口新增：`modelProfiles()`、`modelBindings(ref)`、`bindRoleModel(roleId, expectedVersion, patch)`（生成新不可变角色版本供后续运行使用，不影响已锁定运行）与 `verifyModelBinding(roleOrDriver)`。

### 2.6 异常恢复、资源账本与完整运行观测

- **超步级恢复（`architecture.recoverHarness(runId)`）**：
  - 区分 `NETWORK_ERROR`、`STREAM_INTERRUPTED`、`QUOTA_EXHAUSTED`、`AUTH_FAILED`、`OUTPUT_FORMAT_ERROR`、`CALL_TIMEOUT` 与 `TOOL_OUTCOME_UNCERTAIN`。
  - **工具已完成但后续模型流中断／重启**：直接从已落盘的下一轮模型边界续接，已完成副作用工具**零重复执行**。
  - **副作用工具处于 `dispatched` 但进程崩溃未写回执**：若工具提供可靠外部回执对账函数 `reconcile()` 则按核实结果恢复；若缺少可靠回执则保持 `uncertain` 并转入 `blocked`（`TOOL_OUTCOME_UNCERTAIN`），绝不宣称无回执条件下的“恰好一次”，也绝不盲目重跑副作用。
  - **子代理已完成但父级尚未消费／重启后仍在运行的外部原生任务**：外部 `awaiting-native` 任务继续保持防重投栅栏；已完成的子任务在父级唤醒时精确消费一次。
- **统一资源账本（`architecture.resources(runId)`）**：
  - 记录实际输入、缓存命中、输出、可观测推理 Token、模型请求次数、工具调用次数、上下文压缩成本、重试成本、预估预留与 Provider 回执用量及运行耗时。
  - `byAgent[agentId]` 严格拆分 `own`（自身消耗）与 `subagents`（下属聚合消耗），运行总计仅汇总各实例 `own`，**父子用量零重复统计**；`billedAmount` 保持 `null`，不将本地预估冒充真实账单或服务端硬上限。
- **完整运行观测**：`architecture.inspect`、`detail`、`inspectHarness`、`graph("live")`、`replay` 与 `subscribe` 覆盖角色规格版本、锁定模型、安全脱敏请求与可见响应、上下文容量与压缩事件、工作记忆摘要、工具调用与副作用状态、跨角色通信、跨 Driver 子代理、Task Graph / Blackboard 演化及客观验收结论，全程屏蔽密钥与厂商隐藏思维链。

---

## 3. ChatGPT 官方订阅推理状态与接入边界

保留 Phase 7.1 已实现的官方协议适配器 [chatgpt-plan.js](../../src/mas/chatgpt-plan.js)，本阶段不进行未授权探测，当前维持**未接入（Not Connected）**状态：

1. **尚需满足的应用注册条件**：按 OpenAI Sign in with ChatGPT / Token Sharing 官方规范完成正式应用注册，获取稳定的 `clientId`、宿主身份 `hostId` 与批准的本地回调地址。
2. **用户 OAuth 授权入口**：必须由主进程可信 OAuth 宿主执行完整 PKCE + `state` + `nonce` 流程、校验 ID Token 签名及工作区身份，并单独取得用户显式授予的 `chatgpt.tokens.use.direct` 推理权限（普通登录 scope 不可发起推理）。
3. **当前预览接口限制**：官方 `/v1/responses` 订阅共享通道当前仅面向受限预览模型目录（`GET /v1/models` 中 `visibility === "list"` 的文本模型），要求 `store: false`、`stream: true`、`developer` 角色转换，不支持与计费 API 混用或跨工作区复用。
4. **服务端硬输出上限缺口**：当前预览通道不支持 MAS 调度器预算准入所要求的服务端硬输出 Token 上限（`PLAN_HARD_LIMIT_UNSUPPORTED`），在官方接口提供硬上限或用户在特定受限任务中显式豁免前，MAS 拒绝用该通道承载需要硬上限保证的任务。
5. **后续接入最小操作**：在主进程接入正式注册的 `clientId` 与系统浏览器 PKCE OAuth 宿主，将 `getVerifiedGrant()` 注入 `createChatGPTPlanProvider(oauth)`，并在 Settings / Architecture 模型绑定界面暴露官方连接状态与工作区撤权入口；严禁提取网页 Cookie、借用 Codex CLI 凭据或任何非官方绕过方式。

---

## 4. 受控 HTTP 验收记录与后续边界

- [test/mas-api-harness.test.js](../../test/mas-api-harness.test.js) 使用真实本地 `node:http` 流式 SSE Mock Server 与磁盘 SQLite 完成 A—G 全部验收场景（多轮流式工具循环、并行只读执行、未注册命令与 Schema 拦截、审批挂起与恢复、多角色上下文与记忆隔离、只读边界、超预算裁剪与原子压缩、模型辅助压缩计费、流中断重启后副作用防重放、结果未知阻塞负例、跨 Driver API + Native 委派与缺陷返工、多角色异构模型绑定且零隐式切换、完整 Trace 回放）。
- 导出的 [mas-phase-7-2-harness.trace.json](mas-phase-7-2-harness.trace.json) 已显式标记 `verificationMode: "controlled-local-http-mock-server"` 与 `realPaidModelUsed: false`，仅作为受控 Harness 机制验收证据，不冒充付费模型实机推理证据。
- 完整 Tool Registry、MCP / Skills 生态与细粒度跨工具权限策略按路线在 **Phase 8** 推进；正式 **Architecture 一级前端 UI** 在后续阶段直接对接本轮已固化的业务接口。
