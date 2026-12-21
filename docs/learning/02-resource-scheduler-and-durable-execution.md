# 第二章 · 资源调度、SQLite 持久执行与副作用治理

单个接口智能体在内存里跑完两轮并不难；真正让多智能体系统进入工程可用阶段的，是回答三个问题：**共享额度池怎么管、进程随时崩溃怎么续、外部副作用发出去后怎么不重发**。本章沿着 [src/mas/resource-scheduler.js](../../src/mas/resource-scheduler.js)、[src/mas/store.js](../../src/mas/store.js)、[src/mas/durable-execution.js](../../src/mas/durable-execution.js) 和 [src/mas/tool-governance.js](../../src/mas/tool-governance.js) 拆解这三层机制。

## 1．Resource Scheduler 与共享额度池

在 Character OS 中，用户可能同时拥有多个订阅（如 Codex Plus、Antigravity Gemini / Claude 分池）以及按量计费的 API 模型配置。核心矛盾在于：**多个角色、多个模型往往共享同一个上游额度池或同一个本地工作区**。

### 从角色偏好到实际模型

[组织适配器](../../src/mas/organization-adapter.js) 的 `prepare` 在启动前做有限的确定性匹配。可授权的单文件审阅可以使用已发现且有额度的订阅客户端。写入、托管下级、能力不符或额度未知会排除候选。需要 API 时仍检查用户授权、项目剩余预算和模型能力。运行中的接续和备用绑定由调度器与交接机制单独处理。

[模型配置](../../src/chat-model-profiles.js) 在同一端点解析 `credentialRef`，使多个模型共享一份密文。[ChatService](../../src/chat-service.js) 负责安全保存，[MAS 模型目录](../../src/mas/configured-model.js) 仍按各自 profile ID 固定具体模型。凭据共享、会话选中模型、调度额度池是三个不同维度。

### 启动受理与执行结果

[Studio 控制器](../../src/mas/studio-control.js) 的 `accept` 和 [SQLite 存储](../../src/mas/store.js) 的 `atomic` 共同提交受理结果及首次转正回执，事务提交后才开始外部执行。请求 ID 用于识别同一次重试。校验失败保留草稿，等待额度也可能已被受理。判断项目是否进入历史时不能依赖运行是否成功或是否已有消息。

### 核心调用链

```text
studio-control.start
  → resource-scheduler.js: inventory(project, catalog, tools)
  → policyFor(value, resources)
  → decide({ resources, request, policy, pools, usage, limits, spent, pins })
  → submit(...)          // 在 SQLite mas_admission 落票据并占槽
  → callModel(...)       // 实际发起模型请求前校验绑定与池状态
  → settled(...) / tick() // 释放占用、检测额度恢复并按条件唤醒等待项
```

```mermaid
flowchart TD
  A[角色请求执行] --> B["inventory() 构建资源清单与 pool 归属"]
  B --> C["compatible() 核对 Driver/只读/权限与付费许可"]
  C --> D["decide() 综合共享池、并发槽位与累计预算"]
  D -->|池可用且未超预算| E[写入 mas_admission 票据并派发]
  D -->|池耗尽且 waitFirst| F[进入 waiting 并记录 resetAt]
  D -->|池耗尽且允许自动切换| G[按显式 alternatives 选择下一兼容资源]
  D -->|无合法候选或付费被禁| H[拒绝准入并给出明确 reason]
  F --> I["tick() 轮询池观测与 mas_pool_fault"]
  I -->|用户未暂停且池恢复| E
```

### 关键设计原因

1. **按逻辑池而非按角色计数**：`inventory()` 将不同角色映射到统一的 `pool` 键（例如订阅侧的 `codex`、`antigravity-gemini`、`antigravity-claude`，API 侧由 `apiPool(profile)` 按供应商/配置分组）。当两个角色共用同一个 `antigravity-gemini` 池时，并发计数、冷却故障（`mas_pool_fault`）和重置时间在池维度统一观测，避免把同一池的容量重复计算两遍。
2. **默认禁止静默切到付费 API**：`compatible()` 明确校验付费边界。订阅额度耗尽时，即使本地配置了可用 API 模型，只要策略未显式允许付费替代（`allowPaidFallback` 等策略开关），绝不自动从订阅降级到付费接口。
3. **版本指纹（`pin`）防止配置漂移**：`inventory()` 为每个资源计算 `pin = digest([driver, provider, model, effort])`。当配置在任务等待期间被用户修改，`callModel` 或后续恢复能立刻识别 `PROFILE_CHANGED`，不会把旧授权默默用到新模型上。

### 计算机科学关联

- **操作系统资源分配与避免死锁**：共享额度池 + Provider 并发槽位 + 累计调用预算，等价于带多维向量配额的银行家式准入检查；每次只为即将运行的任务占位，等待前置依赖的父角色不提前占槽，防止“父占槽等子、子无槽可跑”的经典死锁。

---

## 2．Durable Execution 与 SQLite 持久化

多智能体任务可能持续几分钟甚至跨额度重置窗口，App 随时可能重启或崩溃。Character OS 没有引入外部消息队列，而是直接在 [src/mas/store.js](../../src/mas/store.js) 中用 Node 内置 `node:sqlite` 构建了单机强一致的持久执行账本。

### 数据库配置与核心表结构

打开账本时 `openMasStore(filename)` 显式设置三项数据库参数与私密权限（`0o600`）：

- `PRAGMA journal_mode = WAL;`：允许读与写并发，避免界面查询阻塞状态机提交。
- `PRAGMA synchronous = FULL;`：保证事务 `COMMIT` 返回前数据落盘，应对系统突然断电或强杀。
- `PRAGMA busy_timeout = 2000;`：短锁竞争下自动等待而不是立即报错。

七张表各司其职：

| 表名 | 主键 / 约束 | 作用 |
| --- | --- | --- |
| `mas_runs` | `id PRIMARY KEY` | 保存运行最新完整 JSON 快照（状态、任务图、实例、用量、工具回执） |
| `mas_events` | `(run_id, sequence)` | 递增序列号的只追加事件流，支撑时间线、回放与实时订阅 |
| `mas_architecture_versions` | `(project_id, kind, id, version)` | 不可变配置版本表，用 `expected` 乐观锁阻止并发覆盖 |
| `mas_native_sessions` | `session_key PRIMARY KEY`, `binding_id UNIQUE` | 外部原生会话的全局唯一认领表，即使本地释放也保留占用历史 |
| `mas_admission` | `project PRIMARY KEY` | 项目级调度票据与 `revision`，支撑跨重启的排队和唤醒 |
| `mas_pool_fault` | `pool PRIMARY KEY` | 共享额度池故障/冷却记录，重开进程后仍记得池已耗尽 |
| `mas_definitions` | `(project_id, id)` | 角色定义与历史兼容记录 |

### 原子提交与乐观并发控制

1. **快照与事件同事务提交**：`transact(id, change, initial)` 在同一个 `BEGIN IMMEDIATE ... COMMIT` 事务内执行状态演进函数 `change(run, emit)`，随后同时写入更新后的 `mas_runs.snapshot` 和本步产生的所有 `mas_events`。任何一个抛出异常都会整体 `ROLLBACK`，因此界面和恢复逻辑绝不会看到“快照变了但事件没写”或“事件发了但快照没变”的撕裂态。
2. **版本化配置的 CAS（Compare-And-Swap）**：`save(project, kind, id, expected, value)` 在 `BEGIN IMMEDIATE` 中核对 `current?.version === expected`，不符直接抛 `VERSION_CONFLICT`；已启动的运行绑定启动时的版本号，新版本不会注入在途运行。
3. **原生会话不可复用护栏**：`claimSession(key, id, binding)` 使用 `INSERT OR IGNORE` 配合主键唯一性，冲突即抛 `SESSION_IN_USE`。源码注释直接点明了原因：已使用过的外部会话仍带有前一次任务的上下文身份，替换绑定必须申请全新会话。

### 计算机科学关联

- **数据库事务与事件溯源（Snapshot + Event Log）**：将可变当前态（`mas_runs`）与不可变审计流（`mas_events`）绑定在同一 ACID 事务内，相当于数据库中的“物化视图与 WAL 同步提交”，兼顾重启 O(1) 恢复速度和完整因果回放能力。

---

## 3．暂停、恢复、幂等性及副作用治理

最危险的故障不是“请求报错”，而是**请求已经发给外部系统，但本机还没来得及记录结果就崩溃了**。数据库 `ROLLBACK` 只能撤回本地行，撤不回已经发出的 HTTP 请求、已经改写的外部线程或已经落盘的文件。

### 核心状态判定与调用链

在 [src/mas/durable-execution.js](../../src/mas/durable-execution.js) 中，用极简谓词定义危险边界：

- `unresolved(task)`：`attempt(t)?.submittedAt != null && !attempt(t).receipt` — 外部回合已提交，但尚未拿到终态回执。
- `uncertainTool(task)`：`t.failure === "TOOL_OUTCOME_UNCERTAIN"` 或存在已派发但无回执的副作用工具记录。
- `control(run, emit, at, action, target)`：处理 `pause`、`resume`、`cancel`，并借助 `scopeTasks()` 将作用域精确限定到项目、单角色或单任务分支。

```mermaid
flowchart LR
  A[进程重启 / 资源恢复] --> B{用户是否已暂停或取消?}
  B -->|是| C[保持挂起或终止<br/>用户控制压过自动唤醒]
  B -->|否| D{存在 unresolved 或<br/>uncertainTool?}
  D -->|是| E["先做只读对账<br/>supervise / reconcileInterruptedTools"]
  E -->|确认已成功落回执| F[复用既有回执继续下一轮<br/>不重复执行]
  E -->|仍无法证实结果| G[Fail-Closed 阻塞<br/>保留占用等待人工确认]
  D -->|否| H{属于明确额度等待<br/>且原会话可安全续跑?}
  H -->|是| I[自动唤醒原任务一次]
  H -->|否（网络异常/崩溃等）| J[等待用户显式 continueRun]
```

### 四个典型故障场景与治理规则

1. **用户暂停撞上额度恢复**：额度池恢复触发 `tick()` 时，若运行或目标任务存在用户 `pause` / `holds` 标记，绝不会清除暂停自动开跑——**人类显式控制权永远高于自动恢复**。
2. **模型调用前/流式输出前失败 vs 未知提交**：
   - 若外部 Provider 在预检阶段明确返回 `QUOTA_EXHAUSTED` 或 `RATE_LIMITED`（`retryablePreflight`），并未产生外部副作用，可在额度恢复后安全重派一次。
   - 若请求已发出但连接中断导致没有终态回执（`unresolved`），停止请求也不会释放本地占用；重启后必须先走 `supervise` 查询外部会话真实状态，查不到就保持隔离，禁止盲重发。
3. **API 工具循环中途崩溃**：[src/mas/tool-governance.js](../../src/mas/tool-governance.js) 把工具分成只读/幂等与有副作用两类。副作用工具在真正执行前先将 `dispatched` 意图持久化到 SQLite；若在执行后、写回执前崩溃，恢复时 `reconcileInterruptedTools` 无法证明外部操作是否完成，就会置为 `TOOL_OUTCOME_UNCERTAIN` 阻断自动重跑。若回执已经提交（`completed`），恢复后直接按原 `callId` 喂给下一轮模型，累计只执行一次。
4. **“停掉监督”不等于“外部已停止”**：取消或暂停外部可编程/原生任务时，在未收到供应商明确的终态回执前，Runtime 持续把工作区和会话记为占用，防止另一个任务闯入同一个正在被外部进程修改的目录。

### 计算机科学关联

- **分布式系统中的 At-Most-Once 语义与幂等键**：在缺乏全局分布式事务的跨进程调用里，要做到副作用“至多执行一次”，唯一可靠路径是“执行前先落本地意图日志（Write-Ahead Intent）→ 执行后落回执 → 崩溃恢复先查证再决策，无法查证则 fail-closed”。

---

## 4．独立实现练习

建议用 Python（`sqlite3` 标准库）或 Node（`node:sqlite`）不依赖外部服务，完成以下四个微型实验：

1. **共享额度池防重复计数**：建两个模型 `m1`、`m2` 指向同一个池 `poolA`（并发上限 1，配额 2）。编写调度器同时提交两个任务，验证并发始终不超过 1，且总配额在 `m1` 与 `m2` 之间共享扣除；当 `poolA` 耗尽时，验证未授权付费兜底的 `paidApi` 不会被自动选中。
2. **快照与事件原子提交**：创建 `runs` 与 `events` 两张表，在事务函数写完 `runs` 后故意抛出异常。用断言证明未开启事务时会出现数据撕裂，而包裹在 `BEGIN IMMEDIATE ... ROLLBACK` 中两张表均保持原状。
3. **用户暂停压过自动唤醒**：模拟任务因 `QUOTA_EXHAUSTED` 进入 `waiting` 并记录 `resetAt`，随后注入用户 `pause`。推进模拟时钟越过 `resetAt` 并执行 `tick()`，验证任务仍保持暂停，直到显式调用 `resume` 才恢复派发。
4. **副作用崩溃点矩阵**：实现一个带 `idempotency_key` 的模拟写工具，分别在三个点位触发强制退出：
   - 点位 A：写 `intent=dispatched` 之前；
   - 点位 B：写 `intent=dispatched` 之后、外部写已发生、但回执尚未提交之前；
   - 点位 C：回执已提交之后。
   重启后分别检查恢复器的判定结果，验证点位 A 可安全重试、点位 B 必须进入 `UNCERTAIN` 人工核对、点位 C 直接复用回执且副作用总次数严格等于 1。
