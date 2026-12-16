# Character OS 源码学习地图

先读 [第一章 · 一个接口智能体如何完成任务](01-agent-fundamentals.md)。把一次运行看成几张关联的表，追踪运行编号、角色实例编号、任务编号和工具执行编号。下表中的路径均以仓库根目录为基准，函数名可直接搜索。

| 顺序 | 前置知识 | 源码入口和调用关系 | 读完能回答的问题 |
| --- | --- | --- | --- |
| 1．角色规格 | 结构体、集合 | [src/mas/agent-spec.js](../../src/mas/agent-spec.js) 的 `agentSpec` → `driverSpec`、`driverIssues`，再看 [src/mas/architecture.js](../../src/mas/architecture.js) 的 `compile` | 角色模板、版本和本次实例分别在哪里？声明能力需要什么证据？ |
| 2．任务进入运行时 | 回调、图、拓扑排序 | [src/mas/studio-control.js](../../src/mas/studio-control.js) 的 `start`、`dispatch` → [src/mas/runtime.js](../../src/mas/runtime.js) 的 `create`、`drive`、`claimNext` → [src/mas/assignment.js](../../src/mas/assignment.js) 的 `bind`、`assign` | 谁领取一个就绪任务？任务权限如何受到角色限制？ |
| 3．单个智能体 | 异步函数、循环、异常 | [src/mas/api-harness.js](../../src/mas/api-harness.js) 的 `executeHarnessTask` → `processPendingToolRound` 或 `evaluateCompletion` | 为什么调用一次模型不一定完成一次任务？ |
| 4．上下文和记忆 | 哈希表、排序、容量约束 | [src/mas/working-memory.js](../../src/mas/working-memory.js) 的 `retrieveWorkingMemory` → [src/mas/context-manager.js](../../src/mas/context-manager.js) 的 `buildRoleContext`、`buildAtomicRoundGroups` | 哪些内容能被当前角色看到？为什么压缩时要保留成对的工具请求与回包？ |
| 5．工具治理 | 类型检查、幂等性 | [src/mas/capability-registry.js](../../src/mas/capability-registry.js) 的 `builtinRegistry`、`resolve` → [src/mas/tool-governance.js](../../src/mas/tool-governance.js) 的 `canExecuteToolInRole`、`parseAndValidateToolArguments`、`reconcileInterruptedTools` | 参数合法、获准调用、确认执行成功有何区别？ |
| 6．通信与协作 | 队列、邻接表 | [src/mas/assignment.js](../../src/mas/assignment.js) 的 `communication` → [src/mas/domain.js](../../src/mas/domain.js) 的 `permitLink`、`send`、`inbox`、`publish` | 定向询证和共享证据的可见范围有何差异？ |
| 7．组织与讨论 | 树、任务依赖、状态机 | [src/mas/organization.js](../../src/mas/organization.js) 的 `createOrganization`、`createDeliberation` → [src/mas/society.js](../../src/mas/society.js) 的 `startSession`、`completeSession` | 谁能创建下属？如何保留争议和审计证据？ |
| 8．驱动与执行服务 | 进程、协议、序列化 | [src/mas/configured-model.js](../../src/mas/configured-model.js) 的 `resolveRoleModelSelection`，对照 [src/mas/programmable.js](../../src/mas/programmable.js) 的 `dispatch` 和 [src/mas/native-provider.js](../../src/mas/native-provider.js) 的 `reserve`、`claim` | 哪个组件运行工具循环？谁能证明外部会话已经结束？ |
| 9．持久化 | 数据库事务、并发写入 | [src/mas/store.js](../../src/mas/store.js) 的 `openMasStore` → `transact`、`snapshot`、`claimSession` | 为什么运行快照与事件要一起提交？为什么数据库回滚撤销不了外部请求？ |
| 10．资源调度 | 优先队列、互斥、预算 | [src/mas/resource-scheduler.js](../../src/mas/resource-scheduler.js) 的 `inventory` → `decide` → `evaluate`，再看 `settled` 和 `tick` | 两个模型共享一个额度池时怎样避免重复计数？ |
| 11．暂停和恢复 | 状态机、超时 | [src/mas/durable-execution.js](../../src/mas/durable-execution.js) 的 `control`、`park`、`unresolved` → 工作台的 `continueRun` 或 `supervise` | 为什么恢复监督可以不调用模型？用户暂停怎样压过额度恢复事件？ |
| 12．跨执行者交接 | 摘要校验、版本比较、事务 | [src/mas/takeover.js](../../src/mas/takeover.js) 的 `request`、`advance` → [src/mas/handoff.js](../../src/mas/handoff.js) 的 `pack`、`verify`、`choose` → 运行时的 `acceptHandoff` | 哪一步切换任务所有权？哪些证据可以跨角色，哪些必须留在原实例？ |

建议打开 [test/mas-handoff.test.js](../../test/mas-handoff.test.js) 的受控样例，用纸笔画出两条时间线。一条记录数据库已经确认的事实，另一条记录外部程序可能正在做的事。将进程退出点逐步向后移动，判断下一步能否安全重试。练习无需真实账户或模型费用。
