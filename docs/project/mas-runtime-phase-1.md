# MAS Phase 1 · 架构决策与验收

基线为 `77d9590f`，分支为 `feature/character-mas-runtime-v1`。以下调研以 2026-12-12 可核对的原始资料为准。

## 架构决策

在 Electron 所用的 Node 环境内实现 MAS 运行时，用现有 `node:sqlite` 持久化。认知请求沿用 Chat Studio 的 OpenAI-compatible 流式客户端和 Character Telemetry observer。CLI 读取用户选定的现有模型档案，绑定 endpoint、模型和推理档位，使用显式提供的运行时凭据。Native execution 提案使用现有 `ChatService.prepareCorePlan`、确认卡、批准账本、Agent Registry 和后续 Task Store 监督。普通聊天仍使用原有单智能体入口。Phase 1 的调度只在显式运行 CLI 或调用内部运行时时启动。

### 研究取舍

| 原始工作 | 对应机制与决策 |
| --- | --- |
| [Magentic-One](https://arxiv.org/abs/2411.04468) | 将目标、计划和证据与即时进展分开。Phase 1 的 DAG 和追加证据承接前者，运行事件和预算承接后者。Phase 2 可以根据连续无进展信号触发有界重规划。 |
| [MetaGPT](https://arxiv.org/abs/2308.00352) | 用角色、结构化中间成果及校验组织交接。将 SOP 编成可信 recipe 与检查器，保留由模型提出拆解的空间。 |
| [Generative Agents](https://arxiv.org/abs/2304.03442) | 拆分个体观察、私有记忆和反思。每个实例拥有独立上下文，阶段间保留有限私有状态，分享依赖明确发布的证据。 |
| [Improving Factuality and Reasoning through Multiagent Debate](https://arxiv.org/abs/2305.14325) | 先独立形成判断，再传递质疑和证据并更新投票。运行记录保留初始判断、回应和分歧。 |
| [Agentic Supernet / MaAS](https://arxiv.org/abs/2502.04180) | 按任务采样不同架构。组织拓扑与任务依赖分别建模，后续可固定候选拓扑做等预算消融，再考虑搜索。 |
| [MAST](https://arxiv.org/abs/2503.13657) | 分别评估系统设计、协作对齐和验证失败。Phase 1 单独记录依赖、投递、验证、预算及模型失败，便于将运行失败映射到 MAST。 |
| [Large Language Models Miss the Multi-Agent Mark](https://arxiv.org/abs/2505.21298) | 明确区分 Agent 身份、环境、通信协议和可观测行为。实例可在自己的信息边界内决定如何响应。 |
| [Towards a Science of Scaling Agent Systems](https://arxiv.org/abs/2512.08296) 与 [PACE](https://arxiv.org/abs/2611.17610) | 比较架构时保留单智能体，并对齐模型、工具、计算预算和采样次数。把便宜的本地验收与模型调用分别计量。两种样例的结果仅验证机制。 |
| [G-Designer，ICML 2025](https://openreview.net/forum?id=LpE54NUnmO)、[AgentNet，NeurIPS 2025](https://proceedings.neurips.cc/paper_files/paper/2025/file/9a379c1b05793d1c42dc832269834515-Paper-Conference.pdf)、[AgentsNet](https://arxiv.org/abs/2507.08616) | 分别考察按任务构造通信图、可演进的去中心化 DAG、给定网络的协调评估。Phase 1 保存有向边及实际消息轨迹。后续比较边密度、每边成本、丢弃冗余消息和延迟，分别测量管理深度和通信路径。 |
| [MADIAVE，Findings EACL 2026](https://aclanthology.org/2026.findings-eacl.159/) 与 [Agent Societies，2026](https://arxiv.org/abs/2604.02674) | 用受限任务比较讨论协议。把发言权、证据传播和更新记录成事件，可观测分歧、少数证据的去向以及是否过度依赖个别节点。 |

### 框架和协议

| 候选 | 官方状态与工程适配 |
| --- | --- |
| AutoGen / Microsoft Agent Framework | AutoGen 为 MIT，官方处于维护模式。接续框架为 MIT，当前维护 Python/.NET。支持多提供商客户端、工作流 checkpoint 和 OpenTelemetry，数据留存及出境由配置的存储和 exporter 决定。借鉴工作流恢复和高层 Agent 设计。进程内接入需要额外语言运行时。 [AutoGen](https://github.com/microsoft/autogen) · [Agent Framework](https://github.com/microsoft/agent-framework) · [Checkpoint](https://learn.microsoft.com/en-us/agent-framework/workflows/checkpoints) · [Observability](https://learn.microsoft.com/en-us/agent-framework/user-guide/observability) |
| LangGraph JS/TS | 活跃的 MIT 项目，可以使用自己的节点调用其他模型，支持 checkpoint、interrupt 和自定义持久化。LangSmith 追踪可按配置启用，需决定上报目标和内容。与 Node 兼容。借鉴执行前 checkpoint 和节点重放边界。现有授权账本、逐收件人去重及恢复模型调用依然需要应用自己处理。 [仓库](https://github.com/langchain-ai/langgraphjs) · [Persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence) · [Tracing](https://docs.langchain.com/langsmith/trace-with-langgraph) |
| OpenAI Agents SDK JS/TS | 活跃的 MIT 包，支持 Node 22+、OpenAI 和外部模型适配，提供 Session 接口和可序列化的中断状态。服务端 tracing 默认开启，内容及 exporter 可配置或禁用。角色、工具 schema、移交可参考。用现有客户端即可保留用户的模型、档位和用量口径。 [仓库](https://github.com/openai/openai-agents-js) · [Models](https://openai.github.io/openai-agents-js/guides/models/) · [Sessions](https://openai.github.io/openai-agents-js/guides/sessions/) · [Tracing](https://openai.github.io/openai-agents-js/guides/tracing/) |
| MetaGPT | MIT Python 项目。官方仓库与 release 仍可用，未见与微软接续项目同等的维护承诺。配置支持外部 provider、自设 Base URL 和 Ollama。框架以角色、序列化和工作区交付为主。模型请求和本地工作区数据的隐私由部署者负责，未核实其遥测默认值。借鉴 SOP 与类型化成果。 [仓库](https://github.com/FoundationAgents/MetaGPT) · [Releases](https://github.com/FoundationAgents/MetaGPT/releases) · [模型配置](https://github.com/FoundationAgents/MetaGPT/blob/main/config/config2.example.yaml) |
| A2A / MCP | A2A 官方仓库为 Apache-2.0，提供独立 Agent、Task、Message、Artifact 和状态更新的交换语义。MCP 官方规范仓库为 MIT，采用 host/client/server 组织工具、资源和提示。两种协议均可由 TS 宿主采纳且与底层模型解耦。认证、数据披露、运行持久化和遥测由集成端负责。Phase 1 预留本地标识及类型映射。 [A2A](https://github.com/a2aproject/A2A) · [A2A 规范](https://a2a-protocol.org/dev/specification/) · [MCP](https://github.com/modelcontextprotocol/modelcontextprotocol) · [MCP 架构](https://modelcontextprotocol.io/specification/2025-11-25/architecture) |

## 运行时契约

- `registerDefinition` 按项目持久化可复用角色定义。每次 `spawn` 生成独立 AgentInstance，绑定角色、目标、私有状态及权限上限。临时角色可随运行创建。管理关系、通信关系、任务父子关系和依赖关系独立保存。回收会清除当前私有状态并保留实例身份与出处。
- `create`、`drive`、`control`、`reclaim` 与 `exportTrace` 是本地接口。Recipe 的 `start` 与 `complete` 在短 SQLite 事务内同步提交任务、消息和证据。每项认知任务调用一次模型，独立实例可并行，同一实例一次只认领一项。待执行任务可以重排依赖并检查循环。工具调度只接受宿主注册、权限明确的本地函数。
- 模型只看到本实例角色、目标及私有状态，外加当前任务明确订阅的有序消息和可见证据。收件箱按有向边过滤，消息接受发送者内幂等键并校验重复内容。消费、证据发布及任务完成原子提交。群组广播展开成当前拓扑中有权接收的成员。投送上下文有条数和输入计量上限。主动披露由 recipe 审查，运行内容仍可能出现在显式发布的证据与消息中。
- Blackboard 在项目所属的运行内共享，位于专用 SQLite 文件，保留提交人、任务、attempt、证据引用、版本、结论和验证状态。修订追加新记录。独立检查器可写入已验证事实或否定结论。ArtifactReference 仅存引用和摘要，真正打开或校验文件由宿主控制。长期人格记忆没有接入此存储。
- 认领先提交 SQLite，再开始调用。运行重启后，`continue` 保留已完成任务及已消费消息。未过期的认领保留至租期结束。届时不明结果记为失败，继续独立待办，并阻塞依赖该结果的任务。暂停和取消使当前认领失效，仅待执行任务可继续。真实提供商是否接收了已中断的请求可能永远未知，因此不重投。暂停时间计入运行期限。
- 预算限制实例、层级、任务、调用、Token 等效成本、消息、墙钟和并发。模型调用先按输入 UTF-8 字节估算加输出上限预留成本。收到供应商实际 Token 后按实入账，无实际用量时保留预留值。超额报告停止后续调用。这个预检使用估算，提供商内部开销无法在发送前精确测量。模型配置变更会阻止后续调用。调度并发上限按运行计，多个显式实验可独立运行。
- Execution Agent 使用 Codex 或 Antigravity 身份表示执行提案。可信宿主可将提案一次性移交现有严格后台确认卡，绑定工作区、精确原生会话、客户端及到期时间。批准、额度检查、派发、冲突检查、本机能力和监督由既有 Intelligence 管理。MAS 记录卡片 ID；Phase 1 未把外部回执自动转换成 DAG 完成信号，也没有实派任何原生任务。准备卡片时崩溃会留下待核对记录，避免自动创建第二张卡。
- Trace 使用 `character-os.mas.trace.v1`。默认导出包括角色、任务、拓扑、工具、每次模型调用、实际用量与目标模型、实际返回的模型标签、验证、失败原因、耗时和因果顺序。证据导出会另附 Blackboard、消息和 ArtifactReference。默认 Trace 不含私有状态、原始请求、凭据或聊天历史。SQLite 属于本机数据，受目录和文件权限保护，数据库内容没有额外加密。

## 真实验收

使用已配置的 `deepseek-chat` 默认档案与现有流式客户端。本机环境里的 DeepSeek 凭据供 CLI 使用。档案未指定推理档位，请求未发送额外档位。两轮的提供商回包均标记 `deepseek-flash`。输入为虚构样本。

| 运行 | 模型调用与实际用量 | 结果 |
| --- | --- | --- |
| 中心调度 | 4 次，606 Token，3.811 秒 | 中心模型动态提出两个角色和分工。两个实例分别看到 cedar 与 willow 的私有数据，各自提交 35、20。子请求相隔约 1 ms 开始，重叠约 729 ms。中心只用已发布的小计合并为 55，独立本地检查器从原始数据复算通过。 [中心调度 Trace](mas-phase-1-centralized.trace.json) |
| 横向通信 | 4 次，1,756 Token，3.229 秒 | 两个实例分别判断 A 与 B。两边各发布一次证据、一次质疑、一次带因果引用的回应。设施 Agent 从 A 更新为「都不合格」。发言人 Agent 保留 B，但其理由与收到的无障碍条件矛盾。检查器记录独立预期为「都不合格」及 1/2 一致，分歧原样保留。 [横向通信 Trace](mas-phase-1-society.trace.json) |

两次早期横向试跑另用 3,865 Token。一次有更新回复未通过输出格式检查，另一次完成往返但双方沿用各自的初始假设。最终版本将各自观测以独立字段传输。整个真实验收共 16 次请求、6,227 Token。基线单智能体以同一账本题和同一检查器通过受控测试。A/B 的实际 Trace 来自开发过程中执行的 checkpoint，后续添加的 `caseId` 和消息 `addressing` 字段可能缺省，原始事件与 ID 保留。

### 重跑和恢复

使用 Node 24 和现有应用的 `chat/model.json`。命令按照应用默认配置运行，或在创建时用 `CHARACTER_MAS_PROFILE_ID` 明确选择。带远程凭据的配置可使用 `CHARACTER_MAS_API_KEY`，DeepSeek 官方 origin 可沿用 `DEEPSEEK_API_KEY`。密钥由环境提供，不写入 Trace。

```sh
db=/tmp/character-mas/runtime.sqlite
profile="$HOME/Library/Application Support/Character OS/chat/model.json"
node scripts/mas-experiment.js start centralized "$db" "$profile" > centralized.trace.json
node scripts/mas-experiment.js start society "$db" "$profile" > society.trace.json
node scripts/mas-experiment.js start single "$db" "$profile" > single.trace.json
node scripts/mas-experiment.js continue "$run_id" "$db" "$profile"
node scripts/mas-experiment.js trace "$run_id" "$db"
```

`pause`、`resume` 与 `cancel` 接受同一运行 ID。CLI 的 Trace 包含显式发布的证据正文，留在本地时也应放在访问受控的目录。

## Phase 2 接口

在现有 recipe 的 `start` 与 `complete` 钩子上增加可信的重规划入口，接收就绪任务、失败类别、待满足依赖、授权范围和剩余预算，返回可校验的拓扑或 DAG 修改。先实现有界主管层级、独立复核和可重复的重规划决策。把原生任务的确切批准、派发与验证回执接成独立的等待节点，并在原账本中核对归属和幂等，再允许 DAG 消费结果。

评估沿用同一 `caseId`、模型/档位、验证器、Trace 契约与资源上限来比较单 Agent、独立并行、中心式、层级式、对等讨论和混合组织。除当前三种 recipe 之外，其余是可用的模式标识。后续需补齐正式组织算法、多轮轮次策略、跨运行共享知识、跨设备协调、统一配额池、批次统计及正式桌面入口。当前运行时可被显式驱动，应用启动时不会自动续跑或生成后台研究任务。
