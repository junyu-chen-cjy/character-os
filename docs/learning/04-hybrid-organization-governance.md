# 第四章 · 混合组织调度、任务依赖与权限治理

当一个项目里同时有 L1 总体协调者、L2 规划与独立审计角色、L3 两个不同供应商的开发者（Antigravity + Codex）以及本地确定性测试工具时，系统面对的就不再是单线程循环，而是一个**多图并行、异构驱动、带权限上限和闭环返工的并发调度系统**。

本章对应 [src/mas/hybrid-organization.js](../../src/mas/hybrid-organization.js)、[src/mas/studio-control.js](../../src/mas/studio-control.js)、[src/mas/assignment.js](../../src/mas/assignment.js) 与 [src/mas/capability-registry.js](../../src/mas/capability-registry.js)。

模板提供可编辑的初始组织结构，三层视图属于可选布局而非全局强制组织形式（Phase 11.4 / 11.4.1 起支持单成员、平等协作与任意合法混合 DAG，并撤除角色级人工权限胶囊与 6 次调用预算限制，最大程度继承 Codex / Antigravity 原生能力与真实订阅额度）。[草稿编辑逻辑](../../src/mas/studio-operations.js) 的 `syncMembers` 在增删成员后自动维护任务与关系引用，不再用 `needsRebuild` 锁死模板草稿；无 `p.design` 的手动画布会在 [studio-control.js](../../src/mas/studio-control.js) 的 `start()` 中按成员与 `delegates` / `owns` 边合成任务图，`communicates` 仅作横向通信而不产生阻塞依赖。无本地工作目录（`root: null`）的普通问答与研究任务同样可在 API、Codex 与 Antigravity 上直接执行（外部客户端使用隔离启动上下文，跳过强制 `git` / 文件范围检查）；完整长模型输出通过 [store.js](../../src/mas/store.js) 的 `mas_outputs` 表无损持久化，并由 `buildRunSummary()` 经 `snapshot().runSummary` 完整读取（单成员直出、多成员汇总、失败保留部分成果且不伪造结论）。参见 [隔离测试](../../test/mas-organization-adapter.test.js)。

## 1．两张独立的图：委派树与依赖 DAG

在很多初学者写的 Agent 框架里，管理关系和执行顺序混在一张树里——这会导致一个经典缺陷：L1 总体协调者是所有人的上级，但它必须**最后**汇总交付证据；或者两个不同上级的 L2/L3 节点需要按先后顺序传递产物。

Character OS 在 [src/mas/hybrid-organization.js](../../src/mas/hybrid-organization.js) 的 `plan()` 中明确拆成**两张独立校验的无环图**：

```js
validateGraph(executing.map(j => ({ id: j.id, dependsOn: j.after })));
validateGraph(jobs.map(j => ({ id: j.id, dependsOn: j.parent ? [j.parent] : [] })));
```

- **委派树（`parent`）**：表达管理归属、权限继承上限和失败/暂停影响域（不能成环）。
- **执行依赖 DAG（`after` / `dependsOn`）**：决定任务何时就绪（`ready()`）以及上游证据如何自动流向下游（不能成环）。

以 Phase 9.5.2 真实软件生产（TaskDesk）为例，两张图的拓扑关系如下：

```mermaid
flowchart TD
  P["L2 · Engineering Planner<br/>(API · 受控本地)"] --> S1["L3 · Stage 1 核心与持久化<br/>(Programmable · 真实 Antigravity)"]
  P --> B["L2 · Spec & Baseline Verifier<br/>(API · 无依赖同级分支)"]
  S1 -->|"POOL_EMPTY 自动交接<br/>Handoff SHA-256"| S2["L3 · Stage 2 查询与界面<br/>(Programmable · 真实 Codex)"]
  S2 --> A["L2 · Independent Quality Auditor<br/>(API + 只读 source_verify)"]
  A -->|"客观失败回执 (Case 6)<br/>自动生成返工与复验"| RW["L3 · Stage 2 Rework #1<br/>(Programmable · 真实 Codex 新会话)"]
  RW --> RV["L3 · Independent Test Verifier<br/>(确定性本地工具 · 零 LLM)"]
  B --> C["L1 · Overall Coordinator<br/>(API · 汇总交付)"]
  RV --> C
```

注意两条关键路径：
- `Overall Coordinator` 在委派树中是根节点，但在依赖 DAG 中位于**最下游**（等待 `Spec & Baseline Verifier` 与最终复验 `Re-Verify #1` 全部完成才执行），因此在执行前期绝不占用模型并发槽位。
- `Spec & Baseline Verifier` 只依赖 `Engineering Planner`，不依赖 `Stage 1` 或 `antigravity-gemini` 池；当 `Stage 1` 完成后开发池发生受控中断时，它可以毫无阻塞地完成自身工作。

---

## 2．单事务多约束准入与局部故障隔离

混合组织不是把所有就绪任务一股脑丢给 Promise.all，而是由 `createGovernor()` 经由 `runtime.claimNext` 在 SQLite 事务内做**原子准入（`admit()`）**。一个分支想从 `pending` 进入 `running`，必须同时通过六道门：

1. **依赖门（`ready()`）**：所有 `dependsOn` 任务已 `completed`，且当前任务无活跃 `holds`（用户暂停）或 `stop`（取消）。
2. **授权与版本门（`authorized()`）**：项目最新策略未撤销原角色、通信边或写入许可；在途运行的配置版本隔离，修改项目配置不会把新增角色或新权限偷偷注入到正在跑的旧运行。
3. **文件与工作区锁门**：只读分支（`exclusive: false`）可与其他只读分支共享工作区；源码写入或独占分支（`exclusive: true`）与同工作区任意活跃租约互斥，防止两个写入者或“边读边写”撕裂磁盘状态。
4. **Provider 槽位与共享额度池门**：检查目标资源所在 `pool` 是否健康（无 `mas_pool_fault`）、当前并发数是否低于上限。
5. **预算门**：运行累计模型调用数、原生派发数和预算成本仍在上限内。
6. **源码基线门**：对 `kind: "source"` 任务，再次核对工作区基线未漂移且上一棒已核验。

### 局部故障为何不拖垮全局

当某个分支遇到额度耗尽（如 `POOL_EMPTY`）：
- `wait(task, reason, emit, at)` 仅将**该分支**标记等待并写入 `branch.wait` 事件；
- 调度循环继续扫描图上其他就绪分支（例如不同池上的 `Spec & Baseline Verifier`），实现局部故障隔离；
- 若该分支配置了获准候补（`standby`）且满足可迁移条件（`portable(task)`：尚未派发、或流式输出前明确拒载、或仅持有安全边界后的待续接源码阶段，且无未决外部执行），`transfer()` 自动生成 `character-os.handoff.v1` 交接包，将同一任务移交给同级、同上级、权限兼容的接替者。

---

## 3．权限天花板与防止“洗权”

多智能体系统最常见的安全漏洞是**权限提升（Privilege Escalation）**：低权限角色把任务委派给高权限角色，或者在规划外偷偷拉起未授权子代理。Character OS 用四条硬规则封堵：

1. **向上收敛的权限交集**：在 `hybrid-organization.js` 的 `plan()` 中，每个节点的有效工具和文件范围必须同时被项目策略、角色规格、上级约束和 Provider 真实能力取交集；下级不可能拥有上级不允许的写文件权限，项目禁止项覆盖角色声明。
2. **一次性配方建组后立即收权**：`seal()` 在运行初始化时由可信配方一次性创建计划内的实例，随后收回任务级自由创建子代理的能力；厂商原生子代理不自动获得 MAS 内部身份。
3. **写路径严格按模式隔离**：[src/mas/assignment.js](../../src/mas/assignment.js) 仅在 `run.mode === "hybrid"` 且任务经过 `source-workspace.authorizeHybrid()` 审批时开放 `scopedWrite`（`purpose: "source"`）；旧 `organization` 模式对源码写入保持 fail-closed。
4. **禁止自审自证**：拥有独立验收职责的审计角色与执行写入的开发者角色分离，审计角色保持 `readOnly: true` 且无 `sourceWrite` 权限，仅可调用受限只读工具 `file_digest` 与 `source_verify`。

---

## 4．基于客观证据的自主返工与确定性复验

如何避免“模型嘴上说没问题就放行”或“模型胡乱挑刺导致无限返工死循环”？Phase 9.5.2 在 [src/mas/hybrid-organization.js](../../src/mas/hybrid-organization.js) 的 `complete()` 中实现了**客观证据门控的有界返工**：

```text
Independent Quality Auditor 完成
  → complete() 检索 SQLite 账本中该任务已提交的 toolRecords
  → 仅当存在 toolName === "source_verify"、status === "completed"
    且结构化输出 passed === false（含具体 failedCases）的客观回执
  → 且当前返工计数 < audit.maxReworks
  → 在同一运行事务内动态追加两个节点：
      1) Rework 源码任务（kind: "source"，绑定开发者角色，附客观失败样例 + 定向 task-request 消息）
      2) Re-Verify 纯工具任务（kind: "tool"，直接运行 source_verify，零模型调用）
  → 更新 Coordinator.dependsOn 指向 Re-Verify 任务，阻止提前收口
```

注意两个关键工程细节：
- **释放前序已完结的原生会话**：源码工程任务写完并验收落盘后，`complete()` 立即标记该已完结任务的 `nativeSession.releasedAt`（保留历史记录在 `run.nativeSessions` 中）。因此当同一 Codex 开发者进入 `Rework #1` 时，会自动申请一个**全新会话 ID 与全新隔离工作副本**，既避免复用旧上下文污染，又在审计追踪里留下清晰的两回合独立证据。
- **确定性工具分支（`kind: "tool"`）**：返工落盘后的最终复验直接由 `Independent Test Verifier` 以纯本地工具执行 `source_verify(stage=2)`，不消耗任何模型 Token，杜绝了“测试报告被 LLM 润色或幻觉改写”的可能。

### 计算机科学关联

- **图论（DAG、拓扑排序与环检测）**：将组织层级（树）与数据流/控制流（DAG）解耦是工作流引擎（如 Airflow、Bazel 构建图）的核心范式；动态插入返工节点仍需保持新图的无环性与单调收敛（`maxReworks` 有界终止）。
- **并发控制（读写锁 RWLock）**：只读验证分支采用共享读锁（Shared Lock），工程写入分支采用排他写锁（Exclusive Lock），配合单事务内的原子准入，消除竞态条件。
- **能力安全模型（Capability-Based Security & Principle of Least Privilege）**：角色、工具、文件范围均采用白名单交集而非黑名单放行，杜绝“代理洗权（Confused Deputy）”。

---

## 5．独立实现练习

1. **双图环检测器**：用邻接表实现 `validateGraph(nodes)`（Kahn 算法或三色 DFS）。构造一组包含 6 个节点的测试：委派树无环但依赖图含环（拒绝）；依赖图无环但委派树含环（拒绝）；两者皆无环且根节点在依赖图末端（通过并输出合法拓扑序）。
2. **读写锁 + 共享池并发调度器**：实现一个模拟器，维护 `workspaceLocks`（读共享 / 写互斥）与 `poolQuota`。依次提交两个只读审计任务和一个源码写入任务：
   - 验证两个只读任务可并行运行；
   - 验证写入任务必须等待两个只读任务全部释放后才能进入 `running`；
   - 验证当写入池耗尽触发局部等待时，另一池上的无关只读分支仍可继续完成。
3. **客观证据门控的返工状态机**：模拟一次“开发 → 审计 → 返工 → 复验”闭环，设置 `maxReworks = 1`：
   - 场景 A：审计模型口头输出“我觉得有 bug”，但未调用确定性验证工具或工具返回 `passed: true` → 验证运行时**不**生成返工任务；
   - 场景 B：确定性工具返回 `{ passed: false, failedCases: [{ case: 6 }] }` → 验证运行时动态生成 `Rework #1` 与 `Re-Verify #1`，并把 `Coordinator` 挂到 `Re-Verify #1` 之后；
   - 场景 C：如果返工后依然失败且已达 `maxReworks` 上限 → 验证运行时终止而不陷入死循环。
