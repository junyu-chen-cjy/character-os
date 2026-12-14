# MAS Phase 5 · Native Agent Provider 与运行观测

从 `7a610226` 接续。内部入口为 `createMasRuntime(...).native` 和 `runtime.architecture(projectId)`。保留 [Phase 4 合同](mas-runtime-phase-4.md)、普通单智能体聊天及已有的 Organization、Society、Intelligence、Telemetry。未改正式 UI、用户模型、全局执行偏好、账号或部署。

## 长期验收标准

Character OS 中任何可观测的智能体活动，都应当能够通过正式前端找到其来源、上下文、实际行为、当前状态和最终结果。手机一句目标即可启动授权范围内的研究、制作、多轮独立审计、返工、客观验证和交付。展开详情、检查证据和干预均由用户选择。只有必要授权、重大决策或真实阻塞才需要主动请求用户参与。

Architecture 最终覆盖 L1 总体认知、L2 认知与讨论、L3 制作与验证的任意 Native、Programmable、API 角色。前端沿项目、组织、AgentSpec 版本、实例、原生项目与工作目录、原生会话、回合、子代理双向定位。应能从任务看到实际指令、可展示的输入输出、工具与权限、双向消息、模型与推理档位、资源、文件、审计和验收，也能回放拓扑变化、主动打开客户端及执行已获授权的控制。只读查询不得聚焦、切换或创建会话。未提供的能力应禁用并说明原因，未观测的费用、用量和内部团队状态保留未知。停止监督、取消 MAS 调度、原生中止请求及原生已停止分别显示。

## 本机证据与能力边界

本轮 macOS 验收使用 Codex 桌面宿主 `com.openai.codex` 26.1209.41427、`codex-cli 0.177.4` 和独立桌面 Antigravity `com.google.antigravity` 2.40.0。Codex 参考 [App Server](https://developers.openai.com/codex/app-server/) 与 [Subagents](https://developers.openai.com/codex/subagents/)，以本机生成的 App Server schema、实际查询与回执作交叉检查。Antigravity 参考[产品说明](https://antigravity.google/docs/overview)与[自定义能力发现](https://antigravity.google/docs/customization-discovery/)。文档描述、接口存在和本次可验证状态分开处理。下表仅适用于当前桥接方式。

| 能力 | Codex | Antigravity 独立桌面版 |
|---|---|---|
| 项目、会话 | 已验证宿主新建、App Server 精确绑定及原生项目查询。使用 project/list 的根目录匹配，宿主项目登记 ID 单独处理 | 已验证前台新建及续接。项目侧栏 UUID、AX 会话 UUID、桌面索引和本地工作区一致 |
| 角色与消息 | 已验证两次后台 codex-queue，含收件和针对消息的提问 | 已验证新建校验和两次独立桌面投递。当前不支持严格后台桌面发信 |
| 运行与结果 | 官方回合、公开工具事件和原生终态已核实。共享代理读取超时可只读复查持久回合 | 已验证相同输入、明确回答、会话回到空闲。执行终态、实时流、故障原因可能未知 |
| 模型与资源 | 观察到 gpt-6.3-astra / high、订阅额度预检及回合计数器 | 选择器显示 Gemini 4 Carbon / high，记录报告 gemini-4-carbon-high。只计可观察步骤，额度未知 |
| 运行中补充、中断 | App Server 声明 steer、interrupt。需要同一共享服务、一次性审批及当前活动回合。本轮只测控制门禁 | 此桌面桥暂无经验证的精确活动回合控制 |
| 子代理 | 已观察一名真实子代理创建、完成与结果。原生创建和数量要求为 advisory | 发现和内部层级未知，保留不可展开状态 |
| 工具 | 本机 skills/list 返回 13 个启用项。MCP 清单未取到，工具调用仅投影类型、时间、状态与退出码等公开元数据 | 观察到 read_file 请求。Skills 和 MCP 的项目配置发现有官方说明，本桥未取得活动会话完整清单 |
| 暂停、恢复、硬权限 | MAS 可暂停恢复调度。厂商工具白名单、硬只读、禁止及限制原生子代理、原生暂停恢复未实现 | 同左。未使用 Gemini 聊天、IDE 或 agy CLI 代替独立桌面验收 |

角色驱动与层级独立。显式指定原生模型或档位仍拒绝未核实的选择，保留原客户端选择。发现工具不授予工具权限。强制要求 `readOnly`、禁止原生子代理或硬数量上限时，当前原生配置在准入阶段失败。任务中的“只读”“不要联网”“只创建一个”等自然语言约束只作提示。授权路径、审批、绑定、可发送的消息、受管委派、预算和交付物复验由程序执行。工作区基线比较只能发现所覆盖范围内的变化，无法保证厂商进程内部沙箱。

## 生命周期与恢复

- `src/mas/native-provider.js` 在运行的事务内固定实例、组、层级、规格哈希、版本、项目、Provider 与操作。尚无票据即未绑定。`reserve` 先保存随机票据，授权宿主使用 `provision` 的 createSession 回调或两段式 `attach`。创建必须验证新会话首回合包含该票据、时间匹配且没有先前回合。显式 bind 要求唯一原生 ID、同一目录、可派发、空闲且无待审批。标题仅供显示。创建中断按原票据重查。
- 新增 SQLite `mas_native_sessions` 唯一索引与原有运行快照、事件一同提交。同一账本中不同角色不能复用会话。释放只解除本地角色绑定，保留历史占用，不删除用户聊天。更换时需要新的会话及相符的授权。独立的临时数据库没有跨库全局锁，生产宿主须共享同一个持久账本和既有委派服务。
- Codex 后台复用 `organization-native.js`、已批准的项目范围、原生精确目标和外部任务账本。授权固定 run、规格哈希、实例和绑定。每个步骤先检查项目基线、允许的路径、模型及额度池，再认领。使用现有会话与写工作区互斥。共享 App Server 超时后的读取不会发起第二次执行。没有可信终态则继续监督或明确标为未知。
- `native-desktop.js` 接收宿主已确认的前台授权，仅处理隔离的新建和审计步骤。普通严格后台不降级。项目 ID 随审批传递到 macOS 发送前复核。创建前持久认领，仅原账本证明激活失败且没有触碰键盘时允许一次单独授权的重试。发送不明时只读原记录。新会话先排除旧 ID，再核对票据、项目、输入身份、turn、正文和空闲。可用 `reply-verified` 结算结构化回答，`completion` 仍为 `unverified`。停止本地监督不提供终态证明。当前桌面路径不做写操作或依赖该回答自动授权写入。
- native task 在等待授权、额度、并发、派发、运行、等待确认、回复、失败、取消与未知间依证据转换。已认领的任务占用并发，未确定结果保留认领。全局与角色子树预算按 API 调用和受管原生派发计数。原生内部模型调用、计费与子代理消耗无法由此推算。API cost 为既有 Token 预算单位，禁止把它当金额或把角色视图中的原生计数再写入 Telemetry。
- `assignment.nativeInstruction` 生成 `mas.v1` 版本化初始化与任务信封，只附选中的收件、受限证据与引用。回复的 taskId、judgment、messages、可选 request 经严格解析。消息按发送权限、允许的边、类型、replyTo 和证据范围投递。受信 recipe 的同步 `nativeRequest` 仅能通过既有受检命令将 spawn、delegate、replan、tool、execution 提案转为实际操作。没有处理器则拒绝。未获准的提案或错误回复整批回滚，留下拒绝证据。只有成功结算才消费原收件。不会把建议或自然语言当作已执行的命令。

## Architecture 与 Phase 6 入口

| 内部调用 | 语义 |
|---|---|
| `runtime.native.sessions / capabilities / refresh` | 持久身份、证据分级与补齐已核实的历史记录。refresh 需要宿主 registry 和 taskStore，按原始输入、结果哈希和回合匹配，不发消息 |
| `service.graph(ref, kind)` | Template、Planned、Live 共用角色合同。Live 展示实际会话、原生运行和有真实证据的子代理 |
| `inspect(id, options)`、`detail(id, agentId, options)` | 项目级或单角色视图。默认隐藏正文、会话标题与指令。仅已授权宿主可请求 content。原生回答、可公开的模型输出、工具结果及验收产物按任务关联 |
| `reverse(providerSessionKey)`、`inventory(id, agentId)` | 同项目内反查父会话或可唯一定位的原生子代理。按需查询工具元数据，不读取配置凭据 |
| `replay(id, {after, until})`、`subscribe(id, listener)` | 基于提交事件的左开右闭窗口，事件身份为运行 ID 加序号。订阅返回取消函数，进程内推送游标与增量。同库跨进程写入或断线后用游标补读，按事件 ID 去重 |
| `openNative(id, taskId, host)` | 用户主动操作。由既有 openTaskSession 再查精确任务、项目和会话，区分打开请求与确认 |
| `control`、`controlNative` | 前者只控制 MAS。后者只将精确活动回合及审批交给原有 orchestrator 工具。控制回执不直接修改原生终态 |

`activity.js` 映射身份、父子关系、任务创建和重规划、消息发收、模型和工具输入输出、权限、预算、拓扑、原生观察、文件、发现、审计、返工和验收。按 attempt、消息、任务和依赖关联。嵌套工具与子代理事件保留来源时间。历史补录保留追加时间。模型私有工作区、隐藏思考、工具参数、原生配置及无关会话不进入视图。内部 content 参数不是鉴权，未来 IPC 应在项目访问检查后才允许正文、控制和打开客户端，并对具体导出再次脱敏。

Phase 6 复用 AgentSpec、capabilities、受管角色与任务预算、Message Bus、运行事件和 Architecture 查询接口。Programmable Driver 应接入经过核实的受控工具、模型选择、流式回合与干预协议，补齐会话中途的细粒度事件和子代理控制。当前未提供完整 Programmable Driver、跨进程实时订阅服务或正式 Architecture UI。

## 真实验收与复现

独立的 character-os-acceptance-test 项目已有合成区间文件。两次运行均为 L1 已配置 API 角色询问重叠处理，L2 独立审计、询问观察窗口，L1 回复 [0,1000)，L2 再计算并发给 L3。每次四条有因果引用的消息完成消费。L3 由 Character OS 工具直接逐分钟枚举原文件，按服务得到 70、10、0，提交值和复算均为 80。未改测试数据。该任务验证闭环与归属，不支持模型优劣结论。

- [A 与 C · Codex Trace](mas-phase-5-codex.trace.json) 包含 73 条运行事件。宿主自动新建专用会话。额度中断期间旧运行已超时且没有派发审计，复核首条票据与工作区后在新运行中显式绑定。一次项目批准覆盖两个完成回合。第一轮提交后监督进程中断，重启重关联原回合。原生子代理公开结果为 70 minutes，未取得独立初始指令及用量。两轮原生计数为 71,149 和 18,784。API 使用 deepseek-chat，报告 deepseek-flash，两次共 1,003 Token。
- [B 与 C · Antigravity Trace](mas-phase-5-antigravity.trace.json) 包含 65 条运行事件。用户单次同意临时前台测试。首次激活失败发生在键盘和剪贴板操作之前，随后新建独立会话。回合 0 为 READY，2 与 6 为两轮审计。两次公开步骤统计为 34,014 和 22,079，API 两次共 960 Token。AG 额度未知，未对原生执行终态作额外推断。
- Trace 将本机根目录和 API 档案 ID 替换为占位符，摘要按原值计算。原生项目和回合 ID 用于对账。旧事件保留采集时状态，历史补录通过 native.metadata、native.activity 追加。早期未保存的 API 输入输出以消息与 Blackboard 为准。预检与用量口径见 claims 和 dispatch，禁止跨来源累加。
- 内部脚本 `scripts/mas-native-experiment.js` 使用新建的临时目录及本机模型配置文件。显式指定 `CHARACTER_MAS_FIXTURE_PROJECT` 和 `CHARACTER_MAS_TRIAL=codex|antigravity`。Codex 走 start、宿主创建或明确指定的 --bind、bind、prepare、批准精确计划后 approve，恢复走 resume。Antigravity 仅在新的隔离授权下使用 desktop 与 --foreground-approved 及精确项目 ID。observations 只补读已确认回执，trace 导出本地视图。禁止复用本次授权或直接提交临时目录及账本。
- 定向验证使用 `node --test test/mas-*.test.js test/agent-integration-v2.test.js test/autonomous-goals.test.js test/character-runtime.test.js test/character-chat.test.js test/core-api-v1.test.js test/character-network-v1.test.js`。受控测试覆盖身份与上下文隔离、L1/L3 准入、拒绝与回滚、错误终态、重复及错序、恢复、控制与项目范围。真实运行仅对上述 L2 和混合组织作实机结论。
