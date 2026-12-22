# Character OS 源码学习地图

本目录面向希望深入理解 Character OS 混合多智能体运行时核心机制的开发者。所有章节均基于当前仓库真实源码撰写，不包含虚构能力；文中相对路径以仓库根目录为基准，函数名可直接搜索。

从正式界面跟踪一次组织操作时，先看 [organization.js](../../src/architecture-studio/organization.js) 的按钮、[member.js](../../src/architecture-studio/member.js) 的极简本地草稿与 [studio.js](../../src/architecture-studio/studio.js) 的 `action`、`call`、`refresh`。请求通过 [architecture-window.js](../../src/architecture-window.js) 进入 [studio-control.js](../../src/mas/studio-control.js) 的 `command`（含 `organization-adapter.js` 的 SWR 非阻塞模型目录缓存、`store.js` 的 `mas_outputs` 长成果无损存储、`buildRunSummary` 真实成果摘要与去限制化通用组织执行），再沿下表进入运行时。演进与边界见 [Phase 11.4](../project/mas-runtime-phase-11-4.md) 与 [Phase 11.4.1](../project/mas-runtime-phase-11-4-1.md)。

## 分章教材

1. [第一章 · 一个接口智能体如何完成任务](01-agent-fundamentals.md) — 角色规格、实例、任务循环、上下文窗口、工具治理与结果核验。
2. [第二章 · 资源调度、SQLite 持久执行与副作用治理](02-resource-scheduler-and-durable-execution.md) — 共享额度池、SQLite 事务快照与乐观锁、用户暂停/恢复、中断对账与副作用幂等性。
3. [第三章 · 跨执行者交接包与工程工作区保护](03-handoff-and-workspace-protection.md) — `character-os.handoff.v1` 交接协议、任务所有权切换、隔离副本、`node --permission` 验收、目录原子发布与崩溃恢复。
4. [第四章 · 混合组织调度、任务依赖与权限治理](04-hybrid-organization-governance.md) — 委派树与依赖 DAG、并发锁与局部隔离、权限天花板、客观审计触发的自主返工与确定性复验。
5. [第五章 · 从目标到可执行的组织](05-architecture-planning.md) — 三种设计模式、目标分析、角色与任务合同、确定性校验。
6. [第六章 · 运行中的组织如何安全改变](06-live-architecture-governance.md) — 调整请求、局部审批、安全迁移与事务恢复。

## 源码阅读地图

把一次运行看成几张关联的表，沿着运行编号、角色实例编号、任务编号、交接编号和写入操作编号追踪状态流转：

| 顺序 | 前置知识 | 源码入口和调用关系 | 读完能回答的问题 |
| --- | --- | --- | --- |
| 1．角色规格 | 结构体、集合 | [src/mas/agent-spec.js](../../src/mas/agent-spec.js) 的 `agentSpec` → `driverSpec`、`driverIssues`，再看 [src/mas/architecture.js](../../src/mas/architecture.js) 的 `compile` | 角色模板、版本和本次实例分别在哪里？声明能力需要什么证据？ |
| 2．任务进入运行时 | 回调、图、拓扑排序 | [src/mas/studio-control.js](../../src/mas/studio-control.js) 的 `start`、`dispatch` → [src/mas/runtime.js](../../src/mas/runtime.js) 的 `create`、`drive`、`claimNext` → [src/mas/assignment.js](../../src/mas/assignment.js) 的 `bind`、`assign` | 谁领取一个就绪任务？任务权限如何受到角色限制？ |
| 3．单个智能体 | 异步函数、循环、异常 | [src/mas/api-harness.js](../../src/mas/api-harness.js) 的 `executeHarnessTask` → `processPendingToolRound` 或 `evaluateCompletion` | 为什么调用一次模型不一定完成一次任务？ |
| 4．上下文和记忆 | 哈希表、排序、容量约束 | [src/mas/working-memory.js](../../src/mas/working-memory.js) 的 `retrieveWorkingMemory` → [src/mas/context-manager.js](../../src/mas/context-manager.js) 的 `buildRoleContext`、`buildAtomicRoundGroups` | 哪些内容能被当前角色看到？为什么压缩时要保留成对的工具请求与回包？ |
| 5．工具治理 | 类型检查、幂等性 | [src/mas/capability-registry.js](../../src/mas/capability-registry.js) 的 `builtinRegistry`、`resolve`（含 `source_verify`）→ [src/mas/tool-governance.js](../../src/mas/tool-governance.js) 的 `canExecuteToolInRole`、`parseAndValidateToolArguments`、`reconcileInterruptedTools` | 参数合法、获准调用、确认执行成功有何区别？ |
| 6．通信与协作 | 队列、邻接表 | [src/mas/assignment.js](../../src/mas/assignment.js) 的 `communication` → [src/mas/domain.js](../../src/mas/domain.js) 的 `permitLink`、`send`、`inbox`、`publish` | 定向询证和共享证据的可见范围有何差异？ |
| 7．组织与讨论 | 树、任务依赖、状态机 | [src/mas/organization.js](../../src/mas/organization.js) 的 `createOrganization`、`createDeliberation` → [src/mas/society.js](../../src/mas/society.js) 的 `startSession`、`completeSession` | 谁能创建下属？如何保留争议和审计证据？ |
| 8．驱动与执行服务 | 进程、协议、序列化 | [src/mas/configured-model.js](../../src/mas/configured-model.js) 的 `resolveRoleModelSelection`，对照 [src/mas/programmable.js](../../src/mas/programmable.js) 的 `dispatch` 和 [src/mas/native-provider.js](../../src/mas/native-provider.js) 的 `reserve`、`claim` | 哪个组件运行工具循环？谁能证明外部会话已经结束？ |
| 9．持久化 | 数据库事务、WAL、并发写入 | [src/mas/store.js](../../src/mas/store.js) 的 `openMasStore` → `transact`、`save`、`claimSession`、`scheduling` | 为什么运行快照与事件要一起提交？为什么数据库回滚撤销不了外部请求？ |
| 10．资源调度 | 优先队列、共享池、预算 | [src/mas/resource-scheduler.js](../../src/mas/resource-scheduler.js) 的 `inventory` → `policyFor` → `compatible` → `decide`，再看 `submit`、`tick`、`settled` | 两个模型共享一个订阅额度池时怎样避免重复计数？为何不自动切到付费 API？ |
| 11．暂停和恢复 | 状态机、租约、对账 | [src/mas/durable-execution.js](../../src/mas/durable-execution.js) 的 `control`、`scopeTasks`、`park`、`unresolved`、`uncertainTool` → `studio-control.js` 的 `continueRun` 或 `supervise` | 为什么恢复监督可以不调用模型？用户暂停怎样压过额度恢复事件？ |
| 12．跨执行者交接 | 摘要校验、版本比较、事务 | [src/mas/takeover.js](../../src/mas/takeover.js) 的 `request`、`resolve`、`check` → [src/mas/handoff.js](../../src/mas/handoff.js) 的 `pack`、`verify`、`choose` → `runtime.acceptHandoff` | 哪一步切换任务所有权？哪些证据可以跨角色，哪些必须留在原实例？ |
| 13．工程工作区保护 | 文件系统 inode、原子重命名、进程沙箱 | [src/mas/source-workspace.js](../../src/mas/source-workspace.js) 的 `authorize` / `authorizeHybrid`、`prepare`、`createWriter`、`install`、`restoreOriginal` → [src/mas/source-acceptance.js](../../src/mas/source-acceptance.js) 的 `manifest`、`verify`、`check` | 为什么先改隔离副本再整体替换 `src/`？在 `moved` 后崩溃如何防止覆盖外部改动？ |
| 14．混合组织调度与返工 | DAG 拓扑、读写锁、能力边界 | [src/mas/hybrid-organization.js](../../src/mas/hybrid-organization.js) 的 `plan`、`seal`、`createGovernor`（`admit`、`dispatch`、`transfer`）、`complete`、`finish` | 委派树与依赖 DAG 为何分离？局部故障怎样不阻塞同级分支？客观审计如何触发有界返工？ |
| 15．架构规划 | 拓扑排序、接口与模式校验 | [规划器](../../src/mas/architecture-planner.js) 的 `generate` → [设计合同](../../src/mas/design-contract.js) 的 `validate`、`compileTasks` | 为什么三种入口最终能运行同一张图？ |
| 16．运行期治理 | 事务、乐观并发、权限交集 | [演化治理](../../src/mas/evolution.js) 的 `collect`、`operate`、`localChange` → [运行时](../../src/mas/runtime.js) 的 `validateEvolution` → [持久化](../../src/mas/store.js) 的 `transact` | 怎样只增加一个角色，同时保证旧任务不会重跑？ |

## 推荐阅读与动手顺序

- 第四章之后，先跟随第五章把一个自然语言目标转换成任务依赖，再读第六章，比较接受设计和批准运行中变更的两个提交点。

- 初读时配合 [test/mas-handoff.test.js](../../test/mas-handoff.test.js)、[test/mas-source-workspace.test.js](../../test/mas-source-workspace.test.js) 与 [test/mas-hybrid-production.test.js](../../test/mas-hybrid-production.test.js) 中的受控用例，用纸笔画出两条时间线：一条记录 SQLite 已经提交的事实，另一条记录外部进程或文件系统可能正在发生的动作。
- 将崩溃点沿时间线逐步向后移动，判断系统能否在不重复外部副作用、不覆盖用户改动的前提下安全恢复。所有受控测试均无需真实账号或模型费用。
