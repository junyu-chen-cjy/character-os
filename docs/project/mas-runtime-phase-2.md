# MAS Phase 2 · Organization Engine

本阶段沿用 `feature/character-mas-runtime-v1`，基线 `5faf7d15`。独立实例、收件箱、Blackboard、SQLite 认领和消费、模型服务与 Telemetry 沿用 [Phase 1 运行时](mas-runtime-phase-1.md)。

## 组织与任务图

`createOrganization` 持久化目标、验收条件、事实、待确认信息、原生权限范围和所选模型。Root Orchestrator 按实际任务输出结构化计划。它只向主管分配子目标，主管自己决定角色、依赖及需要几层组织。较小目标也可以只安排一个 Worker。主管整合任务在局部计划提交后改绑实际子任务，取得 Blackboard 证据再整合。Root 的确定性验证器读取验收条件和实际证据。模型判断、外部报告和本地确定性结论保留各自来源。

Task Ledger 包含目标、验收条件、约束、子目标和计划。Progress Ledger 由实际任务、未满足依赖、出处和原生状态投影，记录待办、失败、验证和下一步。并行 Worker 的实际区间来自请求开始和结束事件。组织图和任务图分别增版，历史变更在同一 Trace 中保留。

- 任务可以以成功或终态作为依赖条件，后者用于检查失败、生成缺陷和有界返工。完成任务和失败证据都会保留。替换节点只重接尚未启动的下游节点，保留已经验证且仍有效的工作。
- 当前优先调度就绪的本地验证，再按任务优先级调度认知任务。对每个认知实例串行，对独立实例按运行的并发上限并行。父级在同一 SQLite 事务内为下属分配有限调用及 Token 等效额度。并行认领先预留再请求，无用量回包仍占预留额度。
- 返工由独立验证的证据触发。Root 生成新的计划节点，受原审批的文件、目标、原生会话、次数与截止时间约束。对于已知被拒绝的返工计划，可以在原期限及剩余预算内请求一次格式或范围纠正，旧计划与原生首轮均保留。

## 原生工作

`createOrganizationNativeDriver` 供可信本机宿主调用。用 ChatService 的项目阶段确认卡批准一次，将组织 ID、模型档案、工作区、精确会话、读写文件、预算及截止时间绑定到原 Intelligence 授权。原有自主项目驱动器识别归组织所有的阶段，避免两个调度器同时推进同一授权。普通聊天、旧自主项目、移动端和公开 API 沿用现有入口。

1. MAS 将执行提案落盘为 `awaiting-native`。原有 Agent Registry 核对原生会话、模型、后台投递能力和额度池。Task Store 在派发前原子认领同一授权中的槽位，附上组织 ID 和 MAS 子任务 ID。一个项目阶段的原生执行串行，继续使用现有会话和工作区冲突保护。认知任务可同时运行。
2. 排队、已投递、收到部分回复都不满足依赖。原生 Task Store 继续监督实际会话和回合。组织在关联批准槽、原生任务、会话、回合和可靠终态后核对 Git 项目身份与文件摘要，才将结果和工件接入 Blackboard。额度有可信且在授权期内的重置时间时可等待。仅允许对已知没有认领的短暂预检失败进行有限复查。
3. 暂停或取消组织会停止后续派发，原生已提交任务继续由原监督记录跟踪。主动中止原生回合仍使用已有的精确回合确认，停止监控是另一项操作。重开原账本可继续核对同一任务；认领结果不明时不重新派发。超时会保留排队、已开始、原生未知等实际迹象。
4. MAS 会核验授权路径、校验结果和工作区身份。原生 Agent 的工具权限继续由自身沙箱与批准控制。Phase 2 的接线通过本机验收宿主使用原生产模块。桌面启动时不会自动启动新的 MAS 任务。

## 真实层级验收

`deepseek-chat` 档案向供应商发起请求，实际报告模型为 `deepseek-flash`。Root 创建 dispatch lead。该主管独立决定 Atlas 和 Cedar 两项工作及整合分支，产生四层拓扑。两位房间 Worker 在各自目标和上下文中工作，请求重叠约 456 毫秒。Atlas 的就绪设备为 HDMI、支架，缺麦克风，交接给 East。Cedar 的就绪设备为灯、计时器，缺记号笔，交接给 West。独立检查器按原始需求和库存复算了两行结果，也检查了三层以上和 Worker 重叠。验收用 8 次模型调用、9,218 Token、6.348 秒。此前一次试跑通过数据核验但没有证明主管创建并行 Worker，最终检查器把结构和重叠加入通过条件。 [层级验收 Trace](mas-phase-2-organization.trace.json)

## 真实原生派发与返工

按用户指定，复用 `character-os-acceptance-test` 的 Codex 测试会话。只新增合成源文件 `mas-phase-2-roster.json` 和交付物 `mas-phase-2-summary.json`。一次项目批准绑定这条原生会话、一个写入路径和一次返工。实际通过 `codex-queue` 消费两个已批准槽位，各有独立的原生任务 ID 和回合 ID，Task Store 均确认完成。

1. Codex 首轮写出了明确预置的计数缺陷。每个去重名单是 2 人，文件原本把计数写成 3。确定性验证器读取实际文件和源数据，记录缺陷、初版摘要和原生回合。
2. 首个模型返工提案因权限范围被拒绝。一次本机显式续接沿用原批准和原截止时间，只让模型重新制定返工提案。首轮结果及被拒绝的提案均保留，首轮派发没有重放。组织在同一授权下新增真实 Codex 返工节点并替换失效交付。
3. 二次确定性复验验证两行计数均为 2，并核对了原始名单、原有脏工作区和最终文件摘要。最终 SHA-256 为 `20ab04af6b5d0d7e4bcf28cdf1bc4114b38979ebefa615937f543859351d591f`。原试验包含两个未通过输出校验的可选认知分支，运行记录保留其失败。

认知组织共 7 次模型调用、12,282 Token。两次原生回合使用测试会话内的 `gpt-6-luna` / `medium`，原生回合计数器分别记录 550,330 和 446,352 Token，合计含 771,712 缓存输入 Token。两次回合约 35 和 26 秒，整体运行约 276 秒，含审批准备、等待、拒绝与恢复。原生计数与认知用量分别记录。Antigravity 客户端在线，未发现同一测试项目可批准的精确会话，实际派发为零。提交的 Trace 替换了本机绝对路径，保留真实原生关联及验证证据。 [原生派发与返工 Trace](mas-phase-2-native.trace.json)

## 本机复现

```sh
profile="$HOME/Library/Application Support/Character OS/chat/model.json"
node scripts/mas-experiment.js start hierarchical /tmp/character-mas-phase-2/runtime.sqlite "$profile" > organization.trace.json
```

原生验收使用独立临时账本和合成 roster 文件。缺省使用临时工作区中的 `fixture-roster` Git 项目，调用方也可以通过 `CHARACTER_MAS_FIXTURE_PROJECT` 显式指定测试仓库。后者使用 `mas-phase-2-roster.json` 和 `mas-phase-2-summary.json`，只授予后者写权限。先在原生客户端准备与 Git 根目录一致的专用测试会话。每个运行先执行 `start` 及原生预检，再以精确测试会话 key 调用 `prepare` 查看确认卡。确认后使用 `approve` 和卡片 ID，遇到受支持的中断可调用 `resume`。每次都传入同一个临时目录和应用模型档案。 `trace` 可检查原生投递、回合以及工作区证据。

```sh
node scripts/mas-native-experiment.js start "$scratch" "$profile"
node scripts/mas-native-experiment.js prepare "$scratch" "$profile" "$session_key"
node scripts/mas-native-experiment.js approve "$scratch" "$profile" "$plan_id" > native.trace.json
```

## Phase 3 接口

Society Engine 可以沿用 Phase 1 的独立收件箱、消息身份和因果引用，并沿用 Phase 2 的确定性预算、部分失败、图版本、证据验证和 Trace。下一阶段可把有向通信变更与讨论轮次控制作为可信策略接入，分别记录独立判断、证据引用、反驳和无法化解的分歧。中心、层级、单智能体与 Society 的对照使用相同的 `caseId`、模型、工具、验证器和预算。当前运行没有比较架构优劣的统计结论。
