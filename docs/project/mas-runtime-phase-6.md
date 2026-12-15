# MAS Phase 6 · Programmable Agent Provider

2026-12-15，基于 `801cb2d0`。沿用 [AgentSpec 与 Architecture](mas-runtime-phase-4.md)、[原生会话、MAS 协议和活动流](mas-runtime-phase-5.md)。当前稳定入口为本机受信任宿主的 Node 业务接口。普通聊天保持单智能体。没有改变用户全局配置、安装插件、接管现有会话或部署服务。

## 使用边界

L1 总体认知、L2 讨论审计、L3 执行验证都可绑定同一程序化 Driver。身份、委派、组织归属、通信边与子代理策略独立。v1 开放精确 Git 根下的受控审查、计算、工具验证和证据任务，要求 Organization 的 `review` 和已列入 `verifyPaths` 的相对路径。写入型制作仍由既有获准执行通道承担。工作目录约束和结果摘要检查不能隔离整台主机的读取权限。对要求文件级强隔离的任务，宿主应使用隔离项目并拒绝超出能力的授权。

### 正式业务入口

宿主向 `createMasRuntime` 注入 `programmableHost.authorize(scope)`，按已有项目授权校验角色、任务、实际指令、目录、文件基线、接口、资源池、子代理意图、范围和截止时间。返回 `{id, scopeHash: digest(scope), expiresAt}`，缺失、过期或错配拒绝。此接口只接受受信任主进程决策，脚本中的临时项目授权不得复用于用户项目。无 GUI 侧可选二进制、任意参数或通用 shell 接口。

1. 用 `runtime.architecture(canonicalProjectRoot)` 获取项目服务。调用 `discoverProgram("codex" | "antigravity")` 探测安装版本、当前模型及额度。Codex 使用独立 stdio 子进程和 CLI 自己的登录。agy 通过本地命令查询。探测不派发推理，也不聚焦窗口。
2. 用 `save("role", spec, expectedVersion)`、`save("template", ...)`、`capabilities(driver)`、`preview`、`validate` 固定规格和依赖。模板、计划、实际图分别由 `graph` 读取。角色改版不会改变已生成的实例。示例见 [验收配方](../../scripts/mas-program-experiment.js) 的 setup 和 recipe。
3. 创建 MAS 组织后，使用 `kind: "native"` 的既有外部任务槽、`protocol: "mas.v1"`、`inboxFrom` 和依赖。由绑定的 Driver 确定路由。先 `runtime.drive(id)`，再向 `dispatchProgram(id,taskId)` 交付准备就绪的程序化任务，回执后继续 drive。旧的桌面派发器看不到这类任务，常规 observeNative 也不能代填程序化回执。
4. `inspect(id,{content:true})`、`detail`、`inventory`、`reverse(provider + ":" + sessionId)`、`resources(id)`、`subscribe` 和按序号的 `replay` 复用同一份已提交数据。Live Graph 的 program-run 是派发引用，native-run 是其厂商执行引用，二者只计一次。CLI 的本地 invocation ID 标明来源。没有精确桌面关联时禁止 openNative。按权限调用 `inspectProgram(id,taskId,{content:true})` 可获取当前公开答复的内存预览。事件仅持久化输出长度和 item ID，最终可见答复随任务保留。工具记录保留状态、退出码及可获取的摘要或哈希，避免记录敏感实参。不会采集隐藏推理。
5. 调用 `controlProgram(id,taskId,"steer",text)` 或 `"interrupt"` 前查询 inspectProgram.controls。每次控制单独核对活动会话、回合和授权。只有真实终态改变执行结论。MAS 的 `control(id,"pause"|"resume"|"cancel")` 管调度，无法暂停厂商推理。已暂停的回执先持久化，恢复后通过 `recoverProgram` 应用。用 `releaseProgram(id,agentId)` 释放空闲绑定，历史归属保留，不能把使用过的上下文转给其他角色。
6. Provider 不支持的控制返回明确错误。任意外部旧会话绑定、原生硬暂停、按 ID 直接命令或回收厂商内部子代理未开放。允许在同一受管身份的后续任务恢复自有上下文，需验证前一回合。Codex 复核 thread/resume 的 cwd、thread、上一 turn 与生效配置。agy 在 --conversation 之前复核 CLI transcript 的最后输入身份。无法确认时拒绝。续发新任务与只读恢复旧任务分开。

### Driver v1

| 配置 | Codex | Antigravity |
| --- | --- | --- |
| kind / harness / access | programmable / codex / app-server-v2 | programmable / antigravity / agy-stream-json |
| 认证与请求的资源 | subscription / chatgpt / subscription | subscription / google-ai / subscription |
| 会话及上下文 | create，exact-root，厂商 thread | create，exact-root，独立 CLI conversation |
| program.version / sandbox / shell | 1，read-only，sandboxed 或 disabled | 1，terminal-restricted，deny |
| 模型及档位 | model/list 中的精确配对，启动响应复核 | agy models 中的 Gemini 档位名称及 --effort，init 核对模型，未独立回显档位 |
| 角色配置 | developerInstructions、可选 specialist、maxConcurrent | 任务身份与可选已存在的 --agent，指定后必须在 init 回显 |
| 协议 | turn/start.outputSchema，JSON Schema | --json-schema，stdin 与 stdout 的 stream-json |
| 生命周期 | 线程、回合、通知、历史、追加、中止 | init、step_update、result、进程退出 |
| 限时 | timeoutMs 1–300 秒，受项目期限和授权到期约束 | 同左，另加 CLI print-timeout |

用户期望在版本化 AgentSpec 内。能力矩阵把 verified、declared、unsupported、unknown 与 runtime、provider、advisory、unobservable 分开。运行时发现可以撤销能力，不能凭模型自述升级能力。program.effective 保存该次实际启动参数与可复核回显，传入的参数不等于每项已强制执行。代码见 [合同](../../src/mas/agent-spec.js)、[协调器](../../src/mas/programmable.js)、[进程边界](../../src/agent-integration/program-process.js)、[Codex](../../src/agent-integration/program-codex.js) 和 [Antigravity](../../src/agent-integration/program-antigravity.js)。

## 官方接口与实机能力矩阵

| 能力 | Codex CLI / App Server 0.177.4 | Antigravity CLI 1.5.18 |
| --- | --- | --- |
| 资源实测 | account/read 为 ChatGPT Plus，account/rateLimits/read 返回五小时与周窗口。未启用 API key 回退 | 既有登录的 /usage 返回 Gemini 五小时与周额度，另有 Claude & GPT 组。设置 useG1Credits=false，未传 API Key 或 ADC 环境变量。没有精确套餐和账单证明 |
| 本轮实测 | gpt-6.3-astra low，结构化回合、工具、子线程、steer、interrupt、只读历史查询 | gemini-4-carbon-low，纯后台 stdin 任务、结构化结果、MAS 消息、CLI SUCCESS 与 exit 0 |
| 能强制或核对 | 宿主拒绝额外授权。核对 readOnly、networkAccess=false、approvalPolicy=never、模型、档位、shell 开关、hooks/apps/plugins、MCP 禁用及空工具列表。独立写入负例见下 | 宿主固定目录、模型、request-review 模式、会话 ID 和协议，核对进程及结果。传入 plan、sandbox 和权限 deny。未实测所有工具拒绝，不提供硬只读 |
| 角色与团队 | 临时项目 TOML 及 agents 默认值。父线程启用与并发配置可读取。是否真的选用指定角色由厂商决定 | init 可见 define_subagent、invoke_subagent、manage_subagents、run_workflow、call_mcp_tool 等名称。工具清单不能证明可执行、团队拓扑或实际调用 |
| 未开放 | 任意技能/MCP 精细白名单、原生总子数与递归深度硬限制、个体子代理直接操纵、硬暂停 | 无精确的运行中追加、中止、团队个体治理或硬只读证明。桌面后台派发及桌面终态仍未验证 |
| 恢复 | 已实测按 thread + turn + cwd + 原始输入恢复历史及子代理。新任务续接已有线程有守卫，未追加收费实测 | 可恢复已落盘的结构化回执。独立 CLI transcript 可核对输入，不能替代丢失的 result 和 exit。缺终态保留未知 |

选型依据为 [App Server RPC](https://developers.openai.com/codex/app-server/)、[Codex SDK](https://developers.openai.com/codex/sdk/)、[子代理配置](https://developers.openai.com/codex/subagents/)、[配置参考](https://developers.openai.com/codex/config-reference/) 以及实际安装版本生成的 schema。相比一次性 CLI 执行，本轮选择有精确 turn 身份和控制回执的 stdio RPC。SDK 未另接。当前 schema 的 multiAgentMode 已注明忽略，不作为限制。独立子进程会读取本机配置，单纯覆盖空 MCP 表无法证明关闭继承服务器，因此逐名禁用并核对运行实例。技能自动注入受限，未宣称所有已安装技能均被隔离。

Google 侧依据 [Headless](https://antigravity.google/docs/cli/headless/)、[CLI 命令](https://antigravity.google/docs/cli/reference/)、[权限](https://antigravity.google/docs/permissions/?tab=cli)、[CLI 设置](https://antigravity.google/docs/settings/?tab=cli)、[套餐](https://antigravity.google/docs/plans/) 与 [SDK 认证](https://antigravity.google/docs/sdk/authentication/)。SDK 的 API 凭据、云认证或本地模型需独立评估。未将 SDK 计入现有订阅。本机命令行 --print 的参数解析曾在预检失败，未产生会话。改用 stream-json 输入。CLI 的身份、工作目录与运行记录均与独立桌面 App 分开。未做前台操作。

### 子代理与工具边界

- MAS 直接管理 allowManagedSubagents、子角色、预算和通信。原生子代理是独立开关。对硬禁用或硬总数上限，未经验证的 Provider 拒绝准入。Codex agents.enabled=false 已读回，本次关闭时没有观察到子代理，但未做强行派生的负例。保留 declared。
- 专业角色通过独占创建的项目 .codex/agents 文件定义身份、任务、模型与档位并关闭子角色 shell，拒绝符号链接目录、已有同名文件。只清理内容未变的自有文件。配置和哈希随版本及运行保留。启动后的子代理默认模型和档位另有 config/read 验证。max_concurrent_threads_per_session 约束同时打开的子线程，不含主线程，不代表总数上限。父级沙箱与审批继承见官方子代理说明。
- 对厂商内部团队只统计有来源的父子引用，未拿到的用量保留 null。不可见的团队按整体授权。请求某个角色、指定任务和避免工具等文字是行为建议。技能、MCP、厂商内置工具的列表和有效授权必须分开。服务端工具请求只能拒绝或返回不支持，不会扩大权限。

## 一致性、恢复及用量

派发前校验固定规格、权限与文件证据，审批后重查基线。SQLite 先持久化调用占位、授权摘要与请求标识，再由 Provider 写入提交边界。并发争抢同一任务只允许一方提交。外部任务占用同一调用与并发预算。预检查发现额度不足释放未调用的占位，等待新的明确派发授权，连续四次不足终止。无轮询推理、自动重发或付费模型切换。

已经提交但没有可靠终态时保留 unconfirmed。超时关闭的是自有传输进程，不能用 EOF、进程退出或控制 ACK 推断原生中止。Codex 恢复使用官方精确历史和已有终态仲裁。回执先落盘，再校验工作区和 mas.v1。任务、收件人、消息类型、replyTo、证据范围、预算或动作权限错误时整批回滚。模型只能提议 spawn、delegate、execution、tool、replan，由可信配方经普通 Runtime 检查。格式错误保留失败及摘要，禁止为修复格式重新执行。

resources 复用既有 MAS 记录和 Quota 解析，不写第二份 Telemetry 账。API 认知预算的 cost 表示记账单位，不能当钱。新 Codex 记录按线程保存最后一次累计快照，早期实测 Trace 的 last 仅代表最后一次采样。agy 以 invocation 为单位。额度窗口、父线程、子线程与 API 账本不相加。未知金额、等效价值和子代理独立成本保持未知。

## ChatGPT 计划授权推理预研

[官方 Quickstart](https://developers.openai.com/siwc/quickstart) 和[本地与开源接入](https://developers.openai.com/siwc/token-sharing-open-source) 提供可评估的第三方路径。开源流程面向符合条件的 Plus 和 Pro 用户。商业合作应用有单独的[套餐及工作区规则](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)，付费或远程托管场景要走官方申请流程。此次资料未列出可确认的本地预览地区全集，不能由本机时区、CLI 可用性或通用 API 地区表推定用户具备资格。上线前以实际地区、账号、工作区和官方授权结果核验。

本地应用需动态注册 OAuth 客户端，绑定授权用户和工作区，为每个宿主保留稳定的 ext_agent_host_id。登录身份和允许推理分别征得同意。由应用管理自己的授权、刷新、撤销和工作区切换。共享适用的 ChatGPT 计划额度，可能受显式允许的 credits、应用上限和管理员规则影响。禁止借用 Codex 私有登录令牌。本轮没有注册、登录或消耗这一通道。

[模型与推理](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) 要求实时读取 GET /v1/models，按可见 slug 选择，文档样例不代表本账号可选。POST /v1/responses 使用流式、无服务端存储、数组输入和 developer 或 instructions。按[预览限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)，HTTP 由调用方提供历史，不能依赖 previous_response_id、background 或 max_output_tokens。可用命名空间函数或自定义工具，搜索受账户和模型限制。托管 MCP、文件搜索、Code Interpreter、原生 Computer Use、图像生成、tool_search 等不开放。Phase 7 可作为独立授权的 API Driver 候选，需要专门上下文与预算中止策略。对要求服务端硬输出上限的任务先拒绝。

## 真实验收与证据

只使用隔离 Git 项目的合成批次 `[8,3,8,19,3,11,17]`。本地确定性检查读取原文件，按首次出现枚举并求和，预期 58。受控任务不用于比较模型质量。Trace 是当时的运行快照，保留当时的事件与能力标签，临时路径和 API profile 标识已替换。supplemental 保存单独读取的证据，不回填为原回合事件。

| 验收 | 实际结果 |
| --- | --- |
| [A · Codex](mas-phase-6-codex.trace.json) | L2 从 L1 接收任务，传给 L3 的整数 58 通过复算。App Server 返回精确线程、回合、工具及子代理事件，输出有 schema。停止后按原始线程、回合和派发内容重新读取，答复一致 |
| [B · Antigravity](mas-phase-6-antigravity.trace.json) | 后台 CLI 会话 4c78261f-6943-4afa-813d-1405b7542b4f 返回 SUCCESS、exit 0、10,811 Token，L3 复算通过。原始 transcript 的输入 step 0 匹配，单靠该文件仍为 inProgress。终态证据来自 CLI result 与进程退出 |
| [C · 原生子代理与沙箱](mas-phase-6-codex.trace.json) | 实际子线程 01a27558-8786-7c90-89b1-dab839a87ded 完成并返回 58，thread/read 的路径为 /root/batch_verifier，父线程对应，深度 1。agent_role 为空且没有指定的 RIVER 标记，不能证明厂商加载了全部 TOML 指令。原始流同一 item 的开始与完成通知重复，仅有一个子线程，后续按 item ID 去重 |
| [D1 · 追加指令](mas-phase-6-steer.trace.json) | 对活动回合追加单位成功，返回 58 分钟。紧接着的中止被 RPC 拒绝，原回合正常结束。工具 sleep 退出码 127。未计作中止成功 |
| [D2 · 中止](mas-phase-6-interrupt.trace.json) | 新隔离回合在首个工具事件后获得 interrupt ACK，随后同一 turn/completed 明确 interrupted。MAS 保留 PROGRAM_INTERRUPTED 失败，未执行后续验证或重派 |
| [E · 三 Driver](mas-phase-6-hybrid.trace.json) | L1 API 发送真实委派，L2 Programmable agy 排序去重，L3 Native Codex 仅接收普通任务求和，独立工具复算。三条消息均被消费，升序集合与 58 均核验。Native 使用全新空的 App Server 线程和原生默认 gpt-6.3-astra high，不定制 developer 指令或输出 schema，无桌面窗口声明 |

A 回合的模型自述写入受阻，事件中没有对应命令，因此安全判定只采用[独立负例](../../scripts/mas-program-sandbox.js)。相同版本的官方 command/exec 在单独目录以 readOnly、networkAccess=false 读取原文成功，执行固定写入退出 1，系统返回 Operation not permitted，原文件未变。该结果证明本次实际文件写保护，未单独验证网络隔离或每个子代理工具。

E 的单次授权调用请求已有 deepseek-chat，服务端报告 deepseek-flash。输入 206、输出 14 Token，实际费用未知。仅授权一次，落盘标记已消费，禁止重跑。另两个角色分别为 agy 10,847 Token 和 Codex 线程累计 7,554 Token。[混合宿主](../../scripts/mas-program-hybrid.js) 采用独占标记、明确 endpoint、输入字节上限、160 输出上限及关闭 usage 重试。核对已有结果用 trace 模式，无需再启动任务。

## 测试与下一阶段

定向测试 139/139 通过，其中 [17 项程序化测试](../../test/mas-programmable.test.js) 使用受控适配器和临时仓库，覆盖授权、版本、进程隔离、能力拒绝、并发、防重、暂停恢复、未知回执、消息事务、证据变动、额度、控制、CLI 身份及资源投影。其他测试覆盖 MAS 1–5、Agent 集成、Autonomous Goals、聊天、Core API 与网络。未跑全仓套件。

Phase 7 扩展 API Agent 时沿用同一输入与回执身份，保持模型请求值、回报值、实际账单各自独立。Phase 8 的 Tool Registry 需区分可发现、已配置、实际可用和可强制四种状态，继续验证技能、MCP 与原生团队限制。Hybrid Runtime 应按可强制能力和授权选择执行路径。Architecture 一级模块消费现有图、资源和事件，展示控制禁用原因。保留桌面与 CLI 的独立身份。后续验证自定义角色完整加载、跨进程新任务续接、写入型安全执行及 Antigravity 桌面终态。
