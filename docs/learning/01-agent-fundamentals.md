# 第一章 · 一个接口智能体如何完成任务

从一个可手算的问题开始。用户要求“请用工具给出字符串 `你好` 的 UTF-8 字节数和 SHA-256 摘要”。两字各占三个字节，结果应是六个字节。摘要交给程序计算。这个例子沿用 [Studio 受控测试](../../test/mas-studio.test.js) 里的单个 API 角色。测试夹具给它 `text_digest` 权限以演示工具循环。正式角色界面只提供读取文件、编辑文件、运行命令、联网、动用 API 额度五项意图。具体绑定与审批由 [组织适配器](../../src/mas/organization-adapter.js)、[Studio 编译入口](../../src/mas/studio-control.js) 及执行环境处理。

角色库里的定义可多次复用。加入团队时，项目为成员分配新 ID 和组织位置。下表的规格描述实际编译后用于执行的角色。运行实例还会有自己的身份，不能拿角色库 ID 当作会话或任务 ID。

## 1．先分清三种对象

| 对象 | 在例子里代表什么 | 在哪里找 |
| --- | --- | --- |
| 角色规格 | 角色名字、模型绑定、能否使用摘要工具 | `agent-spec.js` 的 `agentSpec` |
| 角色实例 | 本次运行中的具体执行者，有自己的收件箱和私有状态 | `assignment.js` 的 `bind` |
| 任务 | 要处理的输入、依赖、当前状态、执行记录 | `domain.js` 的 `addTask` |

这些文件都在 [src/mas/](../../src/mas/) 下。建议沿着调用栈读，先忽略多角色分支。

`studio-control.js` 中的 `start` 检查用户确认和角色，资源调度器准入后调用 `dispatch`。`runtime.js` 的 `create` 建立运行，`defaultApiHarnessRecipe.start` 通过 `api.spawn` 和 `api.task` 建立实例与任务。`drive` 反复尝试 `claimNext`，取得任务的工作凭据后进入 `execute`。这样，即使有多个工作线程，也能明确本轮结果属于哪一次领取。

```mermaid
flowchart TD
  A[领取任务和预留预算] --> B[取记忆并组装上下文]
  B --> C[请求一次模型响应]
  C --> D{有工具请求吗}
  D -->|有| E[检查权限和参数]
  E -->|允许| F[计算摘要并持久化回执]
  F --> B
  E -->|拒绝或需审批| G[记录拒绝原因或等待]
  D -->|没有| H[检查候选答案]
  H -->|通过| I[发布结果并结算]
  H -->|可修正且预算充足| B
  H -->|无法通过| J[记录失败]
```

## 2．第一轮模型知道什么

在 [api-harness.js](../../src/mas/api-harness.js) 搜索 `executeHarnessTask`。它先通过 `retrieveWorkingMemory` 找回当前任务与角色有权使用的材料，再调用 [context-manager.js](../../src/mas/context-manager.js) 的 `buildRoleContext`。

- `buildPinnedState` 保留目标、验收条件和有效权限。上下文压缩后，模型仍需知道要算哪个字符串。
- `buildSystemPrompt` 写入角色职责和规则。文件、消息、工具返回的文本都可能包含错误指示，不能借此授予权限。
- `buildAtomicRoundGroups` 保持工具调用与返回的对应关系。删掉调用却留下返回，下一次请求可能因协议错误被拒绝。

可以把上下文窗口想成容量有限的数组。先给输出保留空间，再决定能装下多少历史。累计消耗记录所有已用量，两者的数值通常不同。

## 3．模型发出请求，宿主执行工具

`executeHarnessTask` 调用注入的 `model`，经过 `resource-scheduler.js` 的 `callModel` 校验资源绑定，再进入 `configured-model.js` 的模型目录。下面取自请求中的三个字段，省略了其他参数。

```js
selection,
messages: builtContext.messages,
maxOutputTokens: builtContext.metrics.reservedOutputTokens,
```

假设第一轮返回工具名 `text_digest`、参数 `{"text":"你好"}` 和调用编号。模型此时只提供了请求。`processPendingToolRound` 要查工具注册表，用 `canExecuteToolInRole` 核对权限，用 `parseAndValidateToolArguments` 检查结构。涉及审批时，只有真实批准才能继续。

[capability-registry.js](../../src/mas/capability-registry.js) 中的实际计算很短。

```js
const hash = data => ({ bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") });
```

`text_digest` 先用 `Buffer.from(a.text)` 编码。这里的 `data.length` 数的是字节。直接读取 JavaScript 字符串长度会得到 2。随后 `executeOneRecord` 收集结果，`serializeGovernedToolResult` 生成受控回包。工具记录含执行编号、状态和结果摘要。下一轮消息用原调用编号配对。

## 4．第二轮怎样结束

模型读到六个字节和摘要，给出最终文本。`evaluateCompletion` 根据任务配置检查结构、必要工具记录、证据和可选确定性验证器。`settleHarnessTask` 结算本次执行，`reconcile` 检查运行是否可以结束。

**运行完成和答案已经验证是两个判断。** 例如模型可能把六写成八。若只检查工具是否执行过，模型仍可能抄错结果。需要客观保证时，验证器应比较答案中的字节数、摘要与真实回执。没有相应验证器时，应保留模型自报的标记。

如果工具已经执行、应用却在记录结果前退出，数据库里可能只有“已派发”。摘要计算可重新核对。有副作用的操作必须先通过 `reconcileInterruptedTools` 查证结果，无法确认时应阻塞。若回执已经提交，恢复时直接读取记录。

## 5．自己写一个最小版本

先用 Python 字典模拟工具注册表，用列表保存调用和返回。用一个普通函数模拟模型，第一次要求计算摘要，第二次读回包并输出答案。循环最多执行三次。加上权限集合、调用编号和失败分支后，再与仓库里的实现比较。

1. 用 Python 的 `hashlib` 计算 `你好`、`你好\n` 和空串的字节数及摘要，解释为什么换行会影响结果。
2. 向模拟模型注入一个未注册工具和一个数字类型的 `text`。写断言证明两者都没有进入工具函数。
3. 用队列保存工具调用和返回。打乱两个回包的顺序，按调用编号重建配对。对重复和缺失编号分别报错。
4. 用 SQLite 保存每轮状态。在写入回执之后主动退出，重启后验证工具累计只执行一次。再把退出点提前到写回执之前，解释此时能够证明哪些事实。
5. 让模型故意返回八个字节。编写验证器将它拒绝，再限制最多一次纠错，防止循环无限延长。
