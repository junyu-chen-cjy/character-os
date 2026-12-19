# 第五章 · 从目标到可执行的组织

建议先读第四章，了解 Hybrid 如何执行一张已经确定的任务图。本章反过来看这张图从哪里来。

## 同一张画布的三种起点

从 [studio.js](../../src/architecture-studio/studio.js) 的 `action` 进入新建项目，再看 [studio-control.js](../../src/mas/studio-control.js) 的 `command`、`propose`、`preview` 和 `start`。

| 模式 | 第一份结构来自哪里 | 何时调用模型 |
|---|---|---|
| 手动 | 用户编辑角色和连接，先预览再按摘要提交 | 主动请求局部辅助时 |
| 模板 | 由蓝图引用固定的项目版本 | 授权适配时 |
| 自动 | 用户给出目标和约束，规划器提出完整组织 | 请求规划时 |

规划器有独立的模型、上下文和预算。它在组织外工作，不占用 L1，也不会随着接受提案自动开始生产。三种入口都能把选定的版本交给现有运行时。

## 跟踪一次请求

```mermaid
flowchart LR
  A[用户目标] --> B[prepare 与 enrich]
  B --> C[program 或 api]
  C --> D[validate 与 compileTasks]
  D --> E[人工检查差异]
  E --> F[保存项目新版本]
  F -->|单独确认运行| G[Hybrid 或单角色入口]
```

1. 在 [planner.js](../../src/architecture-studio/planner.js) 找到 `configurePanel`。表单只提交绑定选择、修改范围和预算。真正的模型身份和资源信息由主进程核对。
2. 在 [architecture-planner.js](../../src/mas/architecture-planner.js) 顺着 `generate → prepare → enrich → prompt` 阅读。资源池与模型是多对一关系。额度未知时，不能据此断言模型可用。角色库摘要也只有获得许可才会进入请求。
3. 订阅路径 `program` 使用隔离工作目录，接口模型路径 `api` 复用 Harness。两者都返回候选数据。请求编号和提交记录用于防止同一次规划重复消耗额度。
4. 在 [design-contract.js](../../src/mas/design-contract.js) 对照 `schema`、`validate` 和 `compileTasks`。分析写在 `analysis`，角色声明写在 `roles`，工作合同写在 `tasks`。宿主把提案内的角色名标识映射成项目标识，再调用 `compileTopology` 和 `architecture.issues` 检查权限与结构。
5. 用户可以修改提案。接受时重新检查项目版本、锁和差异。运行时根据角色规格生成实例，通过 `assignment.assign` 为每个任务保存责任人、依赖、权限和验收条件。

## 一段依赖怎样变成协作

假设目标是核对实验结果。采集数据和复算统计量可以独立进行，复核者要等两份结果。可以把复核角色的 `after` 写成两个上游标识，任务的 `reviewOf` 引用相同标识。复核角色必须只读。通过验证只能说明依赖关系和权限符合条件，不能证明统计结果正确。

`after` 控制就绪顺序，`owner` 控制托管归属，`links` 描述通信和委派，`binding` 选择执行资源。把四者合成一棵树会让“需要读对方结果”错误地变成“有权管理对方”。任务就绪后，还要经过资源调度与工作区检查。

## 练习

- 阅读 [受控规划测试](../../test/mas-planner.test.js)，把复核对象从依赖列表里移除，预测校验结果，再定位抛错位置。
- 用拓扑排序写一个十行左右的 Python 函数，计算各组就绪任务。假设四个任务共享一个并发槽，解释为什么组宽不能直接当成执行速度。
- 比较一次模型提案和一次用户接受操作，列出两者之间可能变化的三个输入，以及宿主应重新核对的字段。
