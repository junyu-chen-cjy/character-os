# MAS Phase 4 · 统一智能体规格与架构合同 v1

基线 `72d45d0f`，沿用 `feature/character-mas-runtime-v1`。本轮将 [Phase 1](mas-runtime-phase-1.md) 的实例与执行账本、[Phase 2](mas-runtime-phase-2.md) 的组织与原生监督、[Phase 3](mas-runtime-phase-3.md) 的集体认知接到统一规格上。[产品路线](character-os-roadmap.md)规定最高验收标准。用户从手机发一句目标即可获得经多轮制作、独立审计、返工和复验的交付物。用户也可以在正式前端配置、检查和干预运行。

本轮交付本地业务接口和可执行合同。普通聊天继续使用单智能体。未改正式界面、账户、已有配对、跨设备记忆或 VPS。

## 一个实例如何产生

[规格校验](../../src/mas/agent-spec.js) → [模板解析](../../src/mas/architecture.js) → [实例绑定与指派](../../src/mas/assignment.js) → [运行时认领、执行、结算](../../src/mas/runtime.js) → 事件与查询视图。创建、派发和结算复用 MAS SQLite 事务。模型输出由注册的可信 recipe 解析后申请操作，不能直接写数据库、选择任意函数或自行发布已验证事实。

| 维度 | 合同和运行含义 |
| --- | --- |
| Layer | L1 Overall Cognition 处理目标、选型、治理与最终验收。L2 Cognition & Society 处理专业分析、组织、讨论、证据与审计。L3 Execution 处理制作、实验、验证与交付。每层可缺省或有多个角色。层号与树深度独立。 |
| Identity | AgentSpec 的身份、职责和系统指令。项目内可将同一版本多次绑定到不同 key。每次实例化分配独立 ID、私有状态和收件箱。 |
| Driver | API、Native、Programmable 均可在任一层描述。实际准入依赖适配器、权限与能力验证。 |
| Task delegation | `delegates` 授权跨实例派发。实际任务固化 dispatcher、recipient 和 causedBy。向已有实例派发不会产生所有权。 |
| Ownership | `owns` 确定创建者、继承上限、预算子树和回收。管理边 `manages` 另行授权跨角色重排。 |
| Communication | `communicates` 为允许的有向路由，`message` 记录实际投递。可横向、跨层和跨驱动。原生侧只走获准的 Bridge 任务和回执。 |

`agentSpec` 使用 schemaVersion 1，版本号从 1 开始。除上述字段外，保存工具绑定、委派、权限、上下文、记忆、通信、资源及验证策略。旧的 AgentDefinition 仍可注册。Automatic 将动态定义和授予范围适配成运行内规格，组织根默认 L1，其他认知角色默认 L2，执行者默认 L3，可信 recipe 可显式指定层。旧路径默认管理者与所有者相同。显式计划独立解析两类边。旧 `parentId` 保留作历史兼容和子树记账。

[存储层](../../src/mas/store.js) 仅增加 `mas_architecture_versions` 表，按项目、类型、ID、版本追加。写入采用期望版本比较，冲突返回 `VERSION_CONFLICT`。删除追加墓碑，旧的固定引用仍可解析。删除配置不会撤销已授权工作，需要停止运行时应显式取消。模板引用具体角色版本，运行保留解析后的计划、项目策略、实际规格和实例绑定摘要。重开数据库无需读最新模板。旧快照缺少的规格和原生事件保持缺失。

## 驱动与可强制能力

DriverSpec 分别记录 provider、harness、access、auth、resource、billing、profileId、model、effort、workspace、session、observability、controls 和硬要求 required。档案 ID 仅作引用。订阅额度、API 认证和实际计费相互独立。现有执行入口拒绝未经验证的认证、资源或计费覆盖。

| Driver | 目前能执行 | 尚未验证或不可控制 |
| --- | --- | --- |
| API · configured-api | Character MAS 负责实例、独立上下文、结构化消息、工具和自建子代理。沿用 [Model Service 绑定](../../src/mas/configured-model.js) 与 Telemetry。每次运行固定一个用户档案，每次请求复核端点身份、模型与推理档位。 | 单次运行内不同 API 档案混用仍未接入。供应商返回的模型名、用量可能为空。只记录真实返回值。工具绑定不能证明整个执行环境只读。 |
| Native · character-bridge | [组织驱动](../../src/mas/organization-native.js) 复用既有精确会话、项目批准、额度预检、后台投递、监督及文件验收。[Phase 3 实测](mas-phase-3-hybrid.trace.json) 支持 Codex 绑定、生命周期、用量、额度读取和交付物。 | Antigravity 保持已声明、未完整实机验收。当前不提供创建会话、任意指定模型、厂商内部团队发现、限额、禁用、工具白名单或硬只读保证。暂停 MAS 调度不承诺中断厂商已收到的回合。 |
| Programmable | 可保存及校验 CLI、App Server、SDK 等接入描述，沿用统一身份、任务、会话和能力需求字段。 | 当前返回 `ADAPTER_UNAVAILABLE`。需按官方入口实现参数映射、实际事件归一化、认证与计费核验，未启用界面模拟或降级切换。 |

`capabilities(driver)` 逐项给出 status、control 和 source。状态为 verified、declared、unsupported、unknown，强度为 runtime、provider、advisory、unobservable。矩阵覆盖实例与会话、指令、模型与档位、工具与只读、原生子代理的创建/数量/禁用/发现、横向消息、生命周期、暂停/恢复/取消、用量、订阅额度和交付物。结论限定在当前适配器。

宿主可注入同步 `discover(normalizedDriver)` 返回能力名到布尔值的映射。未注入时仅有适配器证据表。发现不可用可撤销支持，正向自报无法把声明升级为验证。实时目标、额度与许可仍在原生派发前核对。硬要求只接受 verified 且由 Runtime 或 Provider 强制的控制项。原生指令里的只读要求为 advisory。明确禁止厂商子代理时，当前两种原生桥接均返回 `HARD_REQUIREMENT:disableNativeSubagents`。

原生任务请求在真正观察到 session 和 turn 后才产生 native-run 节点。NativeReference 保存 provider、会话、原生回合、外部任务 ID、本地实例与任务、事件来源、能力、状态及可用的开始/结束时间。当前 parentRef 和 childRefs 均为 null，internalTeam 为 unobservable。Character OS 创建并交给外部执行的实例只计一次。未知团队规模保持未知。

## 指派与治理

- 结构化 assignment 保存任务版本、项目目标与子目标、约束、输入证据和消息 ID、验收条件、授权、资源、依赖、原因、角色版本、驱动及派发范围。重规划更新版本和依赖，事件保留先前关系。认领时记录 attemptId、任务指令、实际系统指令、有效工具、模型配置及完整请求摘要。结算时关联输出摘要、实际报告模型和用量。原生回执按既有批准和会话身份关联，记录核对过摘要的派发文本。
- Context Builder 按任务选取私有状态、获准收件、当前有效的 Blackboard 条目与工具描述。Society 的独立轮保留原有隔离包。关闭私有状态读取、工作记忆写入、收件箱或 Blackboard 会分别限制对应通道。临时信息不自动写入长期记忆。
- `allowManagedSubagents` 与 `allowNativeSubagents` 分开。前者要求项目允许、现有 spawn 授权、任务允许、父策略及计划边均满足。后者为 null 时表示没有硬性约束。显式禁止或指定数量上限要检查厂商能力。允许使用某项功能不代表厂商提供它。
- 角色、Driver、权限上限、可继承工具、最大直接数量、递归深度、子树调用/成本/并发和全局预算在事务内核对。子任务继承验收条件。继续委派同时受所有者策略约束。显式计划按保守规则传递禁建限制，消费受限来源的消息或任务依赖也会收紧创建权，包括伪装成证据的请求。Automatic 保留原有可信组织协调逻辑，对结构化请求传播限制。子代理可显式回收、叶节点结算时回收或运行结束清理。独立最终验证要求工具输出已核验、仍有效，且有其他实例的前置任务。
- 工具以 ID、类别、说明、Provider 和可配置性注册。支持 character、local、mcp、native-tool、native-skill、provider-capability 描述。绑定分别返回 desired、supported、parentAllowed、effective、unavailable、uncontrolled。API 路径只调用有注册实现、角色绑定、父级继承和 task grant 的工具。认领前复核描述摘要，真正调用前再次确认。实现代码由可信宿主提供，描述摘要不校验函数源码。未新增 MCP 客户端或厂商 Skill 接入。
- 双方通信策略按层、类型、路由、收件权限、群发授权约束，仍使用既有 Message Bus 的去重、定向消费及 replyTo 校验。消息包括任务与信息请求、回复、状态、结果、证据、质疑与反驳、资源、重规划、审计、返工、决策、取消和终止。发送请求不会自动创建任务或改变运行状态。执行需要独立通过调度和授权。

## Architecture 前端业务接口

Architecture 为规划中的一级模块，与 Chat、Workspace、Memory、Settings 并列。角色、身份、模型与推理档位、工具、子代理策略、图编辑、通信检查、模板复用和运行干预最终都应由正式前端提供。此阶段只暴露本机可信宿主的 `runtime.architecture(projectId)`。未来 Core API 需沿用会话身份、项目授权和事件游标，在宿主侧决定是否开放内容查看和控制。前端不接触密钥、数据库、模型客户端或可执行函数。

| 方法 | 前端用途 |
| --- | --- |
| `list(kind, layer?)`、`read(kind, id, version?)` | 查询 role 或 template，按层筛选角色，打开固定版本 |
| `save(kind, value, expectedVersion = 0)`、`remove(kind, id, expectedVersion)`、`copy(kind, id, to)` | 创建、版本化修改、删除或复制。身份与各项策略随角色保存，关系随模板保存 |
| `exportConfig(kind, id, version?)`、`importConfig(kind, json, expectedVersion?)` | 单项 JSON 配置迁移，导入按本地 schema 重验并重新编号。模板所引用的角色版本须先在目标项目存在 |
| `tools()`、`capabilities(driver)` | 注册工具目录及能力证据与限制 |
| `validate(ref, scope?)`、`preview(ref, scope?)` | scope 可传 policy、permissions、model。返回绑定级问题，预览另含计划图及逐角色工具状态。无效引用或结构直接拒绝 |
| `graph(ref, "template")`、`graph(refOrRunId, "planned")`、`graph(runId, "live")` | 模板、选定计划和事件驱动的实例图 |
| `inspect(runId, {after, content})` | 当前状态、用量、预算、规格、实例、任务、原生可观测性、消息、结果和游标之后的事件。after 只过滤增量事件，其他字段是当前快照 |
| `control(runId, action)` | pause、resume、cancel。由宿主续调 drive，人工批准仍走已有审批链 |

`runtime.create` 的 `mode` 保留旧实验模式，`plan.mode` 选择架构策略。省略 plan 或传 `{mode:"automatic"}` 使用现有动态 recipe，初始计划可为空。Manual 使用固定模板 ID 与版本，不允许新增、跳过角色或变更绑定和关系。Template 仅允许通过 omit 省略标记 optional 的角色，不能留下失去所有者的子代理。硬性约束与项目授权仍优先。模板只定义角色和关系，实际项目还需注册能产生任务的 recipe。本轮未实现任意模板自动编排。

图使用带类型和前缀的节点、独立的边、版本和变化历史。Template 和 Planned 只含 binding 及配置节点。Live 只显示已实例化的角色、实际任务、授权连接和已观察事件。assigned、depends-on、delegates、owns、manages、communicates、message、layer、driver、model、tool 和 native-run 可独立过滤。Live 的版本为单调事件序号。Communication Inspector 可从 messageId 查发送者与各收件者层级、项目、任务、时间、来源、证据、消费状态、回复、消费任务产生的后续任务及决策。回复关系和消费后的新工作分别展示。

默认检查视图隐藏正文、目标及指令。可信本机调用可启用 content，查看脱敏指令、消息和已发布结果。私有工作状态和完整模型请求不进入该视图。配置采用字段白名单和常见凭据模式检查，文本脱敏无法识别所有敏感数据。原始任务与工作上下文留在本地 SQLite，不能将原始库或任意项目的详细视图直接公开。

## 验收与复现

[真实 Trace](mas-phase-4-architecture.trace.json) 对应[实验 recipe](../../src/mas/architecture-experiment.js) 和[内部脚本](../../scripts/mas-architecture-experiment.js)。实验使用合成席位数据和约束明确的 Manual 模板。模型按限定格式给出请求、工具选择和判断。此实验验证机制，不衡量自适应选型或相对单智能体的质量优势。

| 项目 | 观察结果 |
| --- | --- |
| A · 实例与身份 | 正例运行 `91537e42-a4d0-4a92-ae91-3f1c96347930`。5 个独立实例、8 个任务。使用已配置的 deepseek-chat，未另设推理档位，返回 deepseek-flash。6 次真实模型调用、2,070 Token、并发峰值 2、运行约 2.3 秒。另有两次本地函数调用。 |
| B · 关系解耦 | L1 委派给已有的 L2 规划者，二者有管理边但无归属边。规划者创建同层 counter，并向无归属关系的预订分析者询证。L3 负责最终独立复算。 |
| C · 权限 | 负例 `91d38564-d46b-4506-a7e6-4c52c5b9812b` 明确要求模型提出越权建议。真实模型一次调用、176 Token。虽然旧 spawn 权限存在，Runtime 仍以 MANAGED_DENIED 回滚，只有 1 个实例。该请求为受控诱发。任务转发、消息伪装、递归、父级权限、预算和原生能力缺口另由离线测试验证。 |
| D · 通信和结果 | 4 条定向消息均已消费。预订分析者依据私有记录算得 19，指出无法按房间拆分。工具测得容量 30，角色报告剩余 11。L3 直接用两份原始记录复算，验证总余额。未验证每间房的余量。 |
| E · 三张图 | 模板和计划各 12 节点、28 边。实际图 20 节点、45 边，包含 5 个真实实例。未创建原生运行节点。providers 是能力报告，negativeControl 是独立负例。 |

本轮没有再次调用 Codex 或 Antigravity。原生发送、回执映射及未知内部团队的回归采用受控适配器。已有 Codex 真实证据来自之前阶段。Antigravity 仍待同项目精确会话验收。

开发者可使用支持 node:sqlite 的 Node，在已有模型档案及相应环境凭据可用时显式复现。下方脚本使用全新本地数据库，会消耗 API 配额。不要提交数据库、凭据或用户私有输入。

```sh
node --test test/mas-*.test.js
scratch=$(mktemp -d)
node scripts/mas-architecture-experiment.js "$scratch/run.sqlite" \
  "$HOME/Library/Application Support/Character OS/chat/model.json" > "$scratch/trace.json"
```

本轮 109 项定向测试通过，包含 [15 项架构测试](../../test/mas-architecture.test.js)、原 MAS、Agent Integration v2、自主目标、Character Runtime、普通聊天、Core API 和 Character Network。未跑全仓测试。

## 下一阶段

优先完成 Native Provider 的精确会话、可控项实测、会话创建与事件映射，然后验证 Programmable Provider 的官方接口与计费边界。后续按[长期顺序](character-os-roadmap.md)推进 API 深化、工具注册、跨 Provider 混合运行、自适应架构、Architecture Studio、自主项目、长时可靠性和手机交付。前端基础可以先接入稳定的图、能力和检查查询。暂停多设备、统一账号、跨设备记忆同步、原创角色与其他非核心开发。
