# Character OS · 开发交接

## Intelligence 6.8 · 持久项目与主动协调

- 从 `feature/character-intelligence-v1` 的 `a3660b12` 接续。项目阶段沿用 Task Store、Pending Plan 和 Runtime。新聊天可以按目标 ID 或交付物目录定位原项目，继承原始目标、验收条件与已核验文件。迭代使用新确认卡绑定当前 Git 状态和修改范围。暂停、恢复与额度等待均受有效批准和预算约束。主动回执记录关键进展、等待及阻塞原因。
- 用户明确授权等待后，项目可跨额度窗口和应用重启继续。恢复时核对工作树、项目身份、额度与会话，已认领的投递不重发。状态不明的旧写入仍会阻挡有冲突的新写入。Antigravity 截断回执通过原生输入身份、会话、投递确认、时间和挑战码关联。功能复核受工具限制时保留成果，只能改派给范围内具有验证能力证据的会话。Codex 保留原生队列及精确会话唤起；队列二进制缺失时沿用既有验证投递入口。
- 6.7「今日清单」仍保留为自动验收受阻。独立 Chrome 检查通过，Antigravity 原生整轮终态仍未知。6.8 的真实续接预览暴露了长交付目录名被落入普通聊天的问题。修复后用原句和真实任务账本、真实 Git 目录重放准备步骤，验证匹配原项目、继承两个交付文件及浏览器功能核验条件，并生成只读待批范围。会话候选由受控输入提供，未调用模型、授权或派单。6.8 的跨重启、额度恢复、去重及替代复核由受控用例验证，综合项目验收仍待进行。
- Workspace 的折叠入口展开为四个额度池及短、周两列，详情展示完整、剩余、已用容量，原始及新增工作 Token、分类用量、API 等效价值、区间和样本。先前已实机目视检查深浅两种模式，系统外观恢复自动。默认 `deepseek-chat` 的真实 `query_quota_intelligence` 调用记录了 Codex 五小时窗 37 个有效样本。GPT‑6.2 Sol / high / standard 分组用 21 条区间、7 个独立窗口，完整容量约 1.02 亿原始 Token，固定费率约 US$0.154／百分点、US$15.40／完整五小时窗。Codex 周窗和 Antigravity 缺少有效容量样本，跨厂商配对和订阅排名均保留未知。固定费率及长期比较口径见 [Character Telemetry](docs/project/character-telemetry.md#quota-intelligence)。
- 上一轮 68 项定向测试通过。本次 4 项项目管理定向测试通过，包括新增的长目录名回归。正式包使用原有 `Character OS Local Development` 证书，指定签名要求一致，4 个 Helper 校验通过，健康端点 HTTP 200。最终 CDHash 为 `b1c778b4abcbb610864dc62d2834452966514c62`。17 个业务文件与安装版逐字节一致，部署前的 14,000 条用量和 6,936 条生成记录逐条保留。产品边界和持续阶段定义见 [产品路线](docs/project/character-os-roadmap.md)。

## Telemetry v2 · Quota Intelligence

- 从 `feature/character-intelligence-v1` 的 `08cc8a58` 继续。沿用 Telemetry SQLite、Task Store、额度刷新和决策工具。Chat Studio 的 `query_quota_intelligence` 可按额度池、窗口、负载和时间段查询。Workspace 额度区增加默认折叠的分析，显示样本、估计和可信度。项目协调按既有刷新节奏读取额度，把可得的容量及同类任务消耗范围提供给规划。原生可用性、用户指定模型和授权预算继续决定执行范围。
- 12 月 9 日 18:24（上海）从安装版数据库只读核对。Codex 五小时窗有 **3,765 条额度读数、34 条有效区间**。其中 GPT‑6.2 Sol / high / standard 的主样本组有 **18 条区间、6 个独立窗口**。每 1 个百分点约对应 **110 万原始 Token**（58.5 万–137 万）和 **9,090 新增工作 Token**（7,570–11,400）。完整窗口约 **1.10 亿原始 Token**（5,850 万–1.37 亿），当时剩余 49%，约 **5,390 万**（2,870 万–6,710 万）。可信度有限，取决于高缓存负载。固定 API 参考约 **0.156 USD / 百分点**，仅计算已分类的 Token。当前可比任务样本不足以换算任务数或拟合订阅权重。
- Codex 周窗有 **3,765 条历史额度读数、0 条有效校准区间**。agy 1.5.18 的原生只读命令实测返回 Gemini、Claude/GPT 两组的五小时及周窗，正式进程已写入新快照。四个窗口的有效归因样本均为 **0**。Desktop/IDE 仍缺少和 CLI 配对的账号证据，Gemini Chat 仍缺少同范围的原生 Token。没有足够的可比独立窗口判断长期变化。7、30 或 90 天比较和固定历史区间由受控样本验证，额外需要相同账号、窗口、模型、档位及相近缓存和上下文组合下的自然使用。
- 四个指定核心参考仓库已核对实际源码和许可证。统计方法独立实现，未引入第三方模块。固定版本、统计口径和取舍见 [Character Telemetry](docs/project/character-telemetry.md#quota-intelligence)。常规采集沿用现有频率，首次迁移读一次可用的本地 rollout，常态只增加 SQLite 记录、查询与每小时本地维护。Chat Studio 查询使用现有工具调用。采样没有新增模型或外部 Agent 请求。
- 7 项新增受控用例和 107 项相关既有测试通过。全量测试的失败名称在 `08cc8a58` 基线复现。稳定签名版使用 `Character OS Local Development`，designated requirement 一致，四个 Helper 核验通过。初次 LaunchServices 打开返回 `-600`，重新启动同一个已签名包成功，健康接口 HTTP 200。安装包内 25 个本轮业务文件逐字节一致，部署前 13,692 条用量和 6,685 条生成记录逐条保留。工具调用用受控响应验证，未向真实模型额外发起此类查询。
- 6.7 的既有结论继续有效。项目级跨 Agent 交接及独立 Chrome 检查通过。系统自动验收仍停在原有阻塞记录，Antigravity 原生整轮终态仍未知。本轮仅改额度观测、分析与其决策接线。

## Intelligence 6.7 · 项目级自主协调补充

- 基线为本地与远端一致的 `a9a3ee5b`。中断前的签名包与其 15 个涉及源码逐字节一致，已通过的 README 实机验收记录保留。
- 多交付物项目由原有 Runtime 调度，继续使用同一份 Task Store 与目标级批准。每轮从当前 Git checkpoint、确切文件、最新原生回合和获准共享的短报告生成指令。缺失成果可追加执行，复核问题需要能在当前文件中验证的证据。取消、授权到期、预算耗尽、投递不确定或证据不足会停止追加工作。
- 执行前刷新精确会话、模型额度池及有效窗口，复用 Decision Engine、Telemetry 和 Experience Learning。仅在批准过的会话及模型之间选择。额度耗尽时，若没有可用替代且已知各限制窗口会在授权期内重置，则保留目标及证据等待。精确额度、模型与档位仍由原生投递预检复核。
- 原聊天持久化交付报告，记录各轮贡献、核验文件、Git checkpoint、复核 Agent 实测、耗时及可得用量。中心模型按关键委托节点调用，额度等待和状态监督使用本地逻辑。中心请求发送范围在批准卡中展示，已发请求在结果不明时不自动重放。
- 当前单个目标最多六次委托、两个返工及三十分钟。文件范围最多八个精确路径，串行推进。自动写入使用已验证的 Codex 通道。Antigravity 的只读复核可凭当前挑战码、实际文件核验和关联回执结项，原生整轮状态仍标作未知；这类回执不能自动开启冲突写入。
- 正式小项目在一次批准后自动生成两轮指令，真实投递 Codex 与 Antigravity，各一次，零额外人工指令。Codex 产出的「今日清单」和使用说明通过隔离 Chrome 实测。Antigravity 完成静态检查，但其沙箱阻止实际浏览器验收。原始目标按授权期限停止，保留已交付的文件和真实工作证据。原生长指令日志截断引起的关联问题已修复，未重发任何外部任务。准确用量、隔离路径和回执详见验收报告。
- 最终包从原生第 12 回合恢复并去重写回一条阻塞回执。53 项定向测试通过。CDHash `ea48b86e670fe53ad1bc789f7e877ae574d5f215`，稳定本地签名及 4 个 Helper 核验通过，健康接口 HTTP 200，10 个改动的业务源码与安装包一致。

## Intelligence 6.7 · Autonomous Orchestration

在 `feature/character-intelligence-v1` 从 `3fb1363c` 继续。用户目标、原始聊天、精确会话与模型、工作区及文件范围、数据共享和时间预算都进入已有确认卡及任务账本。批准一次后可执行、复核、按已取得的具体问题返工，并把结果写回原聊天。

- **授权与恢复。** 每次实际投递在原账本内原子认领一个批准槽位。暂停、取消、撤销、失效及达到预算后禁止新增投递。重启会重新核实原回合，投递结果不明时停止重发。Workspace 可查看目标、步骤、证据和控制状态。
- **成果判断。** 本机核查项目身份、Git checkpoint、工作树范围和指定文件。复核报告必须匹配独立的回合挑战与约定字段。复核前后都检查文件，收到完整的只读 Antigravity 复核可以验收成果，Antigravity 整轮终态仍显示未知。若其指出问题，等待用户决定后续写入。外部 Agent 原有权限继续生效，本机核验也不能充当外部客户端的文件沙箱或限制已经运行的任务。
- **调度和成本。** 复用 Runtime 事件与 Decision Engine 的额度、能力和经验排序。默认最多 4 次委托、1 次返工及 15 分钟，同项目串行。后台等候、复核判断和结果汇报无需中心模型调用，初次 Chat Studio 规划沿用现有请求上限及遥测。
- **Codex 排队。** 原生队列确认与接手、启动、完成分别记录。已批准的目标在共享服务可用时使用原生 `queue --resume`。否则可向已核对的冷会话发一次后台打开请求，唤醒失败不会重新入队。
- **正式验收。** 最终目标只给出 README 质量和写入范围，用户批准一次，关闭 Chat Studio 后 Codex 自动执行及复核。两条原生输入各一次，历时 55 秒，零人工补充、零返工。系统核验 README 是唯一新发生变更的文件，并在原聊天写入最终结果和已核验文件入口。该验收使用同一 Codex 会话二次核对。首轮复核证据不足时如实暂停，第二轮在四次投递上限停止，暴露了旧报告被误认作当前交付物的问题。最终返工只接收能在授权文件中重新核实的摘录。实测结果、耗时和用量见验收报告。
- **剩余限制和部署。** 共享 Codex App Server 未开启，原生活跃回合的补充和中止仍待实机验证。真实自主闭环由 Codex 完成，Antigravity 只读证据结项与保留原生终态未知的规则通过受控测试。71 项定向测试通过。最终签名包 CDHash `e9d99565fe5b740617ad842456dab65e41054765`，沿用稳定本地签名，4 个 Helper 核验通过，健康接口 HTTP 200。

## Intelligence 6.6 · Agent Collaboration

在 `feature/character-intelligence-v1` 从 `1c8eeeda` 继续。沿用 Chat Studio、伴随聊天、Agent Registry、Pending Plan、Task Store、Runtime 和原聊天回执。

- **连续协作。** 同一聊天可用「问一下它」「让它继续」指向已记录的原生会话。只向模型提供有限任务身份和状态，旧指令与报告仍保留在本机。目的不唯一时要求明确目标。用户通过一张新卡批准新指令，原任务的投递与结果保持原样。
- **有限接续。** 一个计划最多四项串行投递，每步显示目标、模型、档位、写入范围及共享内容。批准和各步认领在同一账本，可按任务审查和去重。真实上一回合明确完成后才继续。可按范围传实际报告、Git 分支和提交。工作树变更支持单独在本地查看，内容归属保持未知。项目内冲突写入暂停，客户端自身权限继续生效。
- **客户端控制。** Codex 使用本机 App Server 的 `turn/steer` 和 `turn/interrupt`，要求共享服务和最新原生回合匹配。中止请求获确认与实际停止分别记录。投递排队、等待批准和停止监督分别显示。Antigravity 继续提供真实回复和模型证据，现有专用记录尚无可信终态。接到回复后需要完成证据的后续步骤进入暂停，用户可对同一真实报告另行授权。
- **成果。** 记录核验文件前后的身份，区分现有文件、新建或变更的文件及无法核验的路径。聊天可打开指定的已核验普通文件，打开时再次检查项目范围。原生报告中的来源、测试结果和交付陈述仍属于 Agent 自述。Computer Use 与联网能力按已观测回合提供证据，当前工具权限需要由下属会话核实。
- **正式验收已核实。** 使用现有 `deepseek-chat` 和隔离项目。Codex 的 README 检查实际只投递一次，初次排队后手动打开专用会话才观察到原生回合。联网查询的原生回合含 `webSearch`，实际回复自动回到聊天，引用 Git 官方文档。检查 TextEdit 的委托含原生 Computer Use 调用，最终报告显示输入后未保存，独立检查发现新建未保存文稿内恰有一个合成标记。通过聊天停掉一条旧验收任务的本地监督，外部状态仍为已回复。中止测试时 Codex 已完成，且本机无共享控制 socket，未实际插入或中止活动回合。
- **三轮会话复验。** README 初查、查询数据文件位置、提出 README 改进建议均各实际投递一次到同一个 Codex 专用会话，运行模型为 GPT-6-Luna／medium。两条追问从原聊天提交，其中最后一条只用「它」指代 Codex，用户无须再填写项目、原生会话或模型。原聊天收到对应的实际回执，追问没有重新读取历史报告。
- **文件和三步接续。** 一次批准计划 `45b6440b-4a05-4103-a3c0-9e1c392dd402`。Codex `6302a2e9-549c-4029-b2be-a2bc9fd45555` 用 GPT-6-Luna／medium 在独立 README 追加一行，生成 `collaboration-report-66.md`。系统核验报告路径和文件，从 Chat Studio 的专属按钮打开后，确认 VS Code 显示该报告。项目基线仍为 `c45050b`。Antigravity `efc24f16-eed6-4bbf-999b-0b5c331d741d` 用 Gemini 4 Hydrogen／low 收到确切上一报告和批准的 Git checkpoint，给出实际检查意见。原生投递各一次，原聊天自动收到一次检查回执。第三步因缺少 Antigravity 原生终态而暂停，未认领后续批准槽位，原生投递计数为零。
- **干预及取消。** 已从原聊天停掉新 Antigravity 子任务的本地监督，子任务仍显示 `reply_observed`。将另一张待批准卡取消后输入「确认」，没有重新打开卡片、没有认领，原生投递数为零。共享 Codex 服务未开启，真实活动回合的即时补充和中止仍待实机验收。当前活跃会话如无法核实可接收新任务，交由用户选择等待、原生干预或另一个经批准的目标。
- **Antigravity 原生调查。** 桌面会话摘要数据库可按已定位的会话 ID 读取唯一工作区 URI，并在可观察时核对项目 ID。用此修复冷会话的工作区路径缺失。两个验收会话摘要显示 idle，原生 transcript 记录用户输入和已结束的模型步骤，仍缺少与当前用户回合绑定的完成或停止事件。
- **部署及回归。** 67 项定向测试通过。正式验收发现的路径定位、只读历史回执锁住写入、旧报告指令干扰追问及 Codex 过时运行标记均有定向修复。最终安装包 CDHash `904ea9cd858d3647c7da51e6a13656aa76c4f25c`，沿用 `Character OS Local Development`，designated requirement 一致，4 个 Helper 签名核验通过，健康接口 HTTP 200。安装包内 16 个本轮变更业务文件与工作区逐字节一致。

## 2026-12-07 · Intelligence 6.5 · Agent Coordination Stabilization

从实际 `19726be0` 继续 `feature/character-intelligence-v1`。产品路线明确为 Agent of Agents，复杂执行由成熟下属 Agent 完成。保留聊天、工作台、设置、桌宠、轻量本机工具与 Intelligence 6.1–6.4。

- **批准与消费。** 老版异常记录确实到达共享确认处理器，并且没有对应的自然语言确认消息。卡片与执行回执之间相隔数秒，验收端在回执之后才记录按钮未找到。历史日志没有发起窗口、事件类型或批准版本，无法证明是用户操作、验收输入还是窗口竞争所致。旧界面允许焦点落在确认按钮时由 Return 激活，也接受文档生成的合成点击。新版本拒绝这两条路径。主进程绑定实际窗口、所属分支、原始消息和卡片版本。在原任务账本记录点击或文字确认，并用同一次持久化写入认领消耗与任务 ID。修改后的输入有独立批准版本。重放、无证据旧接续和断电后不明投递均不会自动重发。
- **意图和接续。** 统一当前目标路由。简短报告查询保留本地路径，追加接续和记忆更正首先进入相应工具。追加接续使用只读核对及准确后续计划工具，隔绝可能提前终止计划的经验查询。接续绑定精确来源、目标、完成条件和数据范围，停止监督会撤销尚未发生的自动发送。实际回复经范围校验再作为引用资料传递，清理已识别的原文占位符。
- **模型和终态。** Codex 选择模型后会保留推理档位弹层，折叠按钮只在那里恢复。改为先读取展开状态，再在发送前复验项目、会话、前台焦点、模型和档位。核对已知模型的额度池，额度耗尽或选择不匹配时暂停投递，未知额度单独记录。首次部署还发现 Codex 当前空输入提示可作为 AX 文本返回，补修需区分可发送草稿，再通过测试。Antigravity 原生 transcript 的 `DONE` 对应模型步骤。独立验收的两个 transcript 没有足以绑定用户回合完成的终态，旧会话级 Stop 推断已移除，继续保留真实回复及完成未知。
- **Memory 和回执。** 同一事务更新正文、当前版本、检索索引和历史修订。常规记忆的旧摘要、实体和标签随原正文失效，经验卡的结构化路由范围保留。聊天回执继续按任务与事件去重，聊天关闭期间仍写原记录。系统通知诊断区分跳过、提交到 Electron 和系统 show 回调，用户是否看到横幅需要独立观察。
- **正式回归。** 现有 `deepseek-chat` 检查实际运行应用。对合成点击及焦点上的 Return，计划和原生投递数均未变化。单次真实点击的任务 `729facdd-a0ba-4724-ba23-1a7d73db7495` 在关闭聊天时完成，原生日志仅有一笔输入，回合记录 `gpt-6-luna`／`medium`，原聊天自动出现一次对应回复。关闭前后计划 ID 一致，拒绝后的文字「确认」不会续用旧授权。合成记忆从 v1 更正到 v2，新聊天实际调用 `get_memory` 后只有更新后的颜色，未检索到旧值。80 项协调定向测试和 271 项原功能回归通过。
- **真实接续。** 给已完成 Codex 任务追加 Antigravity 检查。源指令未重发，子任务 `d8bc5277-b75f-483b-980c-09ba71b3ef72` 的实际回复自动回到原聊天。早期接续规划曾额外询问报告分享，已取消该分享并收窄最终构建的工具范围。该接续卡记录了指针激活，验收记录无法独立核实该次激活的发起者。另一个正式 README 双步计划只批准一次。Codex `95a85ca0-5bca-4da0-90f6-2ebf06e5ef00` 明确完成后，把真实原文传给 Antigravity `a73ed8f2-55c9-4ba2-98ec-8f9857d21a97`，无残留占位符，同一授权认领两步。两个真实回合各一条指令，Antigravity 回复在原聊天出现一次，完成状态未知。隔离项目仍只保留上轮的 README 改动。合成记忆已从工作台删除并复查。
- **可复用边界。** 后续协作可直接复用精确会话定位、持久化批准及投递认领、原生回合证据、有限范围接续和后台回执。最终包复验「追加一个只读检查方案」，只生成一张对应任务的卡，没有提前请求读取报告正文。文字取消绑定该卡，未投递。系统受信指针事件可能来自桌面辅助功能或物理输入，应用无法单独给出物理点击证明。新目录仍可能需要在原生客户端注册。macOS 回调可复查，横幅显示未得到独立证实。
- **部署。** 初次部署与正式验收后的必要补修沿用 `Character OS Local Development`。最终 CDHash `11adce6af363e6e328658a4a4b74b89c7742f3ed`，designated requirement 一致，4 个 Helper 通过签名校验，本地健康接口 HTTP 200。逐字节比对 22 个变更业务源码通过。

## 2026-12-05 · Intelligence 6.4 · Experience Learning v1

从实际 `3dd2289e` 继续 `feature/character-intelligence-v1`。Character Intelligence 的四个子阶段已实现。

- **证据。** 沿用任务账本保存用户授权、实际客户端状态、已核对的原生会话与回合、决策依据、原报告和用户反馈。经验卡只存汇总及追溯引用，默认仅本地。可得到的原生模型、档位、时间和 Token 分别标注来源。Codex 无确切每回合 Token 时保留未知，Antigravity 的 transcript 计数只代表可见模型步骤。仅收到回复、状态未知、取消或未核实完成的记录不会被统计为成功。技术故障与用户质量评价分开。
- **巩固与路由。** Memory 的 Experience 分类保存 Agent、模型、规划和错误原因聚合，支持明确确认的偏好、工作流、规划及恢复策略。聚合使用同类的不同原生回合，90 天滚动窗口，过时汇总归档。至少三条已评价证据才可能改变排序；用户显式策略按任务类型、客户端和可选模型或额度池生效。已有目录可核实的模型及档位才能作为额外候选。显式选择、原有资格、额度、授权和预算仍由 Decision Engine 与执行器约束。
- **控制。** 单次任务评价、原因改正和返工信息绑定确切任务。聊天可用本地工具查看经验或决策采用的经验 ID。编辑、固定、归档、重新启用或删除走原 Memory 记录；归档和删除即时退出排序。现有 Workspace 明细展示来源。经验统计与本地读取、排序没有新增后台模型请求，当前不提供可选模型总结。
- **通知。** 只在真实任务状态跃迁时发布相应系统提示。给已完成来源任务追加接续只修改元数据时不再发布旧完成通知。聊天回执去重沿用原路径。
- **验证。** 76 项定向测试通过，覆盖同回合去重、未知与取消状态、隐私范围、用户纠正、禁用删除、显式模型选择及重启持久化。初次部署后，正式验收发现策略的同值范围字段会被 Memory 去重合并，经验确认卡请求也可能误入 Computer Use。补修后再次执行 `npm run deploy:mac`。最终沿用 `Character OS Local Development` 身份，designated requirement 一致，CDHash `21af9928c2fc86d8cb22b2e2e5c2f04f6d680920`。主程序及 4 个 Helper 签名校验通过，健康接口 HTTP 200。
- **实机。** 用正式 Chat Studio 的现有 `deepseek-chat` 配置批准一次无副作用的 Codex 投递。原生回合完成，实际报告和合成标记精确匹配，并读取到真实回合模型。生成 3 条只存本机的经验记录。质量初始为未知，用户确认的评价仅写入该任务。下一次推荐读到两条相关经验并记录了依据，单条已评价样本的排序权重为零。重启后同一批经验 ID 和反馈仍可读取，任务经验查询未带出报告正文。最终安装包与 15 个变更业务源码逐字节一致。
- **路由对照。** 在正式 Chat Studio 批准一条同类任务优先 Antigravity 的临时验收策略。推荐从 Codex 切换到 Antigravity，决策记录包含该经验及权重。显式指定的 Codex 模型保留。通过绑定记录的确认卡删除验收策略后，推荐回到 Codex，决策记录不再引用该策略。路由对照只查询真实可用候选，实际 Agent 投递总计一次。
- **范围。** 自动采集从允许 Memory 的新委托开始，未批量转化旧聊天和任务。旧任务可通过显式反馈纳入，仍要求可核实的证据。汇总只反映近期已观测任务与明确用户评价，缺少原生模型或可归因用量时显示未知。

## 2026-12-05 · Intelligence 6.3 · Decision Engine v1

从实际 `a666f62e` 继续 `feature/character-intelligence-v1`。决策工具复用 ChatService 的结构化确认、Orchestrator 的精确目标投递和 Runtime 的监督及接续。决策与偏好保存在原任务账本中。

- **上下文与路由。** 按需读取原生会话、模型目录、推理档位、可核实的额度窗口、近期遥测、任务阶段，以及唯一对应项目的 Git 分支和提交。当前 Character 模型独立标注。长期记忆遵循已有隐私设置，只检索当前目标相关条目。路由支持均衡、质量偏好、低消耗偏好、尽早重置和延续会话。显式指定的客户端、模型及档位保持约束。实测延迟仅在相同测量口径和足够样本时辅助排序，能力及低成本偏好单独标为用户声明。
- **计划与授权。** 提案记录目标、候选及选择依据、具体可执行步骤、成功条件、来源和资源限制。一次批准一项明确投递。新接续绑定已投递任务 ID、精确目标、成功条件以及是否共享源回复。只有真实终态完成且具有符合条件的报告才投递，保留原指令。运行时全局暂停和授权撤销会拦住尚未认领的接续。
- **动态调整与成本。** 对失败、额度耗尽、客户端不可用及成功条件不满足给出有来源的状态。未知、待批准和仅有回复的任务暂停推进。可由用户发起最多两次重新规划，每次重新批准。默认每次决策至多五轮模型请求，每轮输出上限 1,800 token，并用累计输入估计限制上下文。状态观察、自动接续及证据判断消耗零后台模型请求。
- **限制。** 第一版可执行计划以单次委托或绑定已有任务的单步接续为单位。任意多步骤 DAG 与自动 LLM 重新规划未纳入。Antigravity 的实际回复与明确完成继续分开。外部 Agent 自身 token 消耗由客户端和订阅管理。
- **验证。** 53 项定向测试通过。正式验收发现会话工具列表缺项、规划预算估算过紧及显式计划请求可能退化为文本回答，补修后重新签名部署。最终 designated requirement 一致，4 个 Helper 通过，CDHash `9e9a464db0d7b4103891cba8d0a9f7bd79918f1d`，健康接口 HTTP 200。安装包与 10 个变更业务文件逐字节一致。
- **正式 Chat Studio。** 现有 DeepSeek 配置读取两套真实客户端、模型及额度证据，选出 Codex 并存下依据。按目标和已验证测试会话范围生成了一步可批准计划，Codex 实际只投递一次，回合完成，合成标记精确匹配并自动回到原聊天。普通多轮、只读 Memory 汇总和 TextEdit 基础查询在同一验收聊天中通过。指定模型保留在待批准计划，取消后的投递数为零。全局暂停时新批准的已投递任务接续未发送，撤销授权后恢复 Runtime 仍无投递。模拟确认了额度耗尽、失败、未知状态、成功标记不匹配和最多两次重新批准的重规划。已投递任务追加接续实机通过：一个来源不满足标记时暂停；一个 Antigravity 目标有未终结旧委托而拒绝投递；换用无未终结委托的验收会话后，既有 Codex 来源原指令保持不变，关联的 Antigravity 子任务实际投递并返回精确回复，回执写在批准聊天。Antigravity 只观测到回复。补挂旧任务时，Runtime 的系统通知可能再次提示该来源的既有完成状态；聊天新回执仍按照任务 ID 去重。

## 2026-12-05 · Intelligence 6.2 · Character Runtime v1

从 `f32d0942` 继续 `feature/character-intelligence-v1`。Runtime 在主进程拥有一个唤醒定时器，任务、授权、执行记录和全局暂停都延用 `chat/delegations.json`，旧委托记录沿原格式读取。

- **任务。** 支持绝对时间、相对延迟、按 IANA 时区的每日计划、固定间隔、真实额度窗口重置前提醒、依赖明确完成的本地任务及精确会话的当前或下一回合只读监督。后台动作是本机通知或基于现有会话快照的工作概况。跨 Agent 自动投递沿用已经批准的接续计划及严格终态条件。
- **恢复。** 启动或唤醒重算到期任务。错过的周期合并执行一次，夏令时缺失时间跳过当天、重复时刻只执行一次。聊天窗关闭不影响 Runtime。运行中崩溃且通知结果不明的记录转为未知，既有 Agent 回合继续按原身份读取。主动监督读数有并发和超时限制；自动观察近期委托时保留既有 24 小时窗口。
- **权限与成本。** 创建、修改、暂停、恢复、取消及静默设置由共享 Pending Plan 确认。修改使用记录版本防止旧批准生效。默认本地授权 30 天、最多 180 次运行，可缩小范围或撤销。最多 64 个开放日程，本地判断和报告消耗零后台 LLM 请求及 token。静默时段、DND、频率限制或通知权限可能抑制系统提示，原聊天仍保留本地记录。
- **界面。** Workspace 原任务区增加全局暂停、定时状态、单项控制和展开执行明细。Chat Studio 与桌宠聊天共用既有回执。系统通知不唤起或聚焦窗口。临时聊天仍遵循不落盘策略。
- **验证。** 45 项定向测试通过。执行一次 `npm run deploy:mac`，designated requirement 一致，4 个 Helper 验证通过，CDHash `675bbed1dbeedc890c000c5717b65636a4e0edb0`，健康接口 HTTP 200。安装包与 8 个变更业务源码逐字节一致。
- **实机。** 用现有 `deepseek-chat` 在正式 Chat Studio 创建并批准短延迟提醒。关闭聊天后 macOS 回报通知已显示，原聊天回执一次。另一项提醒保存后重启，执行及回执均一次。正式 Codex 回合完成并返回合成标记，Runtime 自动回写匹配回复。Workspace 全局暂停、单任务暂停、取消和恢复全局均成功，取消任务事件数为零。真实 Codex 短窗口条件写入了准确的重置前触发时间，窗口超出 180 分钟允许的提前量，测试提醒已取消，到点触发与去重由模拟时钟覆盖。
- **限制。** 新增日程的自动动作限本机提醒和只读工作报告。跨 Agent 接续继续由最初批准的两步委托提供，Runtime v1 不向已投递的任务补挂新自动投递权限。终态未知的 Antigravity 回复保持未知完成状态。物理休眠补执行由模拟时钟覆盖。

## 2026-12-05 · Chat Context 与 Agent Execution 稳定化

从 `7d80a86d` 继续 `feature/character-intelligence-v1`。

- **根因。** 对原对话结构运行旧过滤器，「你怎么没回答我」和「确认」前紧邻的助手消息都被移除，较早的 TextEdit 相关普通轮次仍然保留，两个真实回复也都提到了 TextEdit。第二个场景只有文字确认，未产生真实发送工具或待确认记录。旧 Task Store 的 22 条记录均没有聊天归属，监督通知只刷新现有工具进度。正式验收进一步发现，监督调度从按写入顺序返回的待处理任务里取首条。六天前尚无终态的 Antigravity 记录排在最新 Codex 任务前，令 24 小时门槛直接跳过整个定时器。修复后按近期任务独立调度，老记录仍可查。
- **上下文。** 两个聊天入口使用同一组装器，以用户消息与对应助手回复为单位处理历史。普通多轮保留，历史执行与后台报告不会作为请求指令回放。新任务使用隔离执行上下文，短确认和可关联的任务追问走本地分支。脱敏请求审计只记录角色序列、末尾角色、当前消息匹配和工具调用配对。
- **确认。** 真实委托工具生成计划，绑定计划、聊天分支、原始用户消息、批准目标、指令、接续和范围。卡片或唯一计划的短确认通过同一处理器消费计划，之后直接投递。计划有效期 15 分钟，已取消、已消费和已过期的计划不可复用。
- **反馈。** 任务账本携带聊天来源。主进程将观察到的状态、回复和接续事件按任务 ID 与内容去重，保存到原对话并同步两个窗口。旧任务仅通过唯一原对话里的确切任务 ID 回填。接续仅在第一步明确完成且得到实际回复之后执行。经确认授权的文本续接只传该次回复，限制为 12,000 字符，命中常见凭据格式时暂停。
- **构建。** 38 项定向测试通过。正式验收发现旧记录饿死定时器及普通上下文被误判为任务追问后，补修并重新执行签名部署。最终 designated requirement 一致，4 个 Helper 通过，CDHash `616fc9c3f0d6c43f07c3b863bce68bfd7058fef4`，健康接口 HTTP 200，10 个已安装业务源码与工作区一致。
- **正式验收。** 用原有 `deepseek-chat` 配置在正式 Chat Studio 的同一测试聊天完成真实 Codex 投递。修复调度后，已完成的原 Codex 回复自动补回且账本仍只有一条原任务，追问比对到精确回复。最终再次按 TextEdit 只读查询、指定 Codex 投递、无新消息等待、结果追问的顺序实测，自动回执只对应一笔投递，追问返回该回合回复。跨 Agent 计划一次点击批准，Codex 明确完成后，核对 Antigravity 实际收到的指令包含完整、正确的本次 Codex 回复，Antigravity 的实际润色回复自动回到原聊天，状态为「已收到回复，完成状态未知」。另一个指定 Codex 计划输入「确认」后只投递一次。取消一项待确认计划后输入「确认」，本地提示无有效计划，账本无投递。关闭 Studio 期间实际回复写入原聊天，重新打开后桌宠、Studio 与历史文件各核对到同一消息 ID 一次。真实 DeepSeek 普通多轮保留了相邻问答，遥测汇总和 TextEdit 只读进程查询均通过正式工具。远程记忆检索、隔离及提取由定向回归覆盖，实机验收聊天禁用记忆写入。脱敏实机记录确认当前用户消息匹配，工具调用与结果逐个配对。

## 2026-12-05 · Character Intelligence 6.1 · Agent Orchestrator v2

从实际 HEAD `50f4668d` 建立 `feature/character-intelligence-v1`。沿用桌宠聊天和 Chat Studio 的确认、Agent Registry、原生投递、Task Store、Quota 和 Workspace。

- **双向通信。** 保留客户端、项目、会话和模型档位查询、按会话投递及注册项目内的新建会话。投递前记录已存在的回合 ID 和已知会话 ID，投递后通过精确会话、时间和指令关联新回合。Codex 使用 App Server 回合及同一回合的本机 rollout 终态证据。Antigravity 使用本地 transcript 和已知 hook 证据，单独显示「已收到回复」。额度与失败只报告明确的客户端证据。
- **实机。** Codex 向同一个已核实的历史测试会话发送两条不同的只读测试指令。App Server 最终读回两个不同的新 turn、两条精确回复及 `completed`。轮询初期的 `interrupted` 后来被改写为完成，因此无对应 rollout 终态事件时先显示未知。Antigravity 第一轮因应用无法前置而在输入前中止，前置后在已核实的空草稿中提交一条测试指令，从新会话的 step 0 读取精确回复。该次结果只有回复证据。实机检查使用真实适配器和本地数据源，没有通过正式 Chat Studio 对话同时操作两个客户端。
- **监督与接续。** 应用主进程按近期任务进行轻量观察，不调用 LLM 查询状态。Workspace 可以停止监督、查看完整本地工作报告及接续链接。Chat Studio 显示关联任务的当前状态。一个明确的跨客户端请求可在同一张确认卡预览两项任务。仅在同项目、第一项取得回复并明确完成后，接续才会带已批准的后续指令、项目路径、分支、Git 提交和完成状态发送。接续占用先写入 Task Store，结果不明时保留记录以避免重投。源报告全文不参与自动接续。
- **授权与验证。** 每个聊天请求最多弹一次委托确认，明确目标锁定在确认范围内。聊天停止会传到尚在等待的投递和原生操作。停止监督会阻止尚未开始的自动接续，客户端中的任务仍使用客户端的独立停止能力。定向测试覆盖拒绝、跨客户端确认隔离、并发接续去重、监督停止、旧回合过滤及 Codex 暂态。跨客户端授权接续只在替身上验证。Antigravity 新注册项目内建会话、额度耗尽、补充输入和正式窗口里的完整接续尚未实机验证。Antigravity 无可靠终态时保留回复状态。
- **部署。** 34 项定向测试通过。一次 `npm run deploy:mac` 成功，沿用 Character OS Local Development，designated requirement 一致，4 个 Helper 验证通过，CDHash `0ea5fddbb9e537a976da0e4ba695e512e5f5142b`，健康接口 HTTP 200。安装包 16 个变更源码与工作区逐字节一致。

## 2026-12-05 · Computer Use 稳定化与范围收缩

- 当前分支 \`feature/character-computer-use-v2\`，本轮实际起点为 \`a0ff2f16\`。产品转向人格、长期记忆、目标理解、资源调度和跨 AI 生态的 Agent 协调。复杂 GUI 优先委托给具备所需能力的外部 Agent。待用户验收后继续 Character Intelligence。本轮没有开启 Character Intelligence 或 Agent Orchestrator v2 开发。
- 保留 macOS 运行中和前台应用、显示器和窗口列表、目标窗 AX 与单窗口截图、应用唤起、窗口切换、受控 AX 按钮、可验证正文输入、快捷键、滚动和非敏感系统状态。文件搜索、文件与目录打开继续走已有文件工具。Cua SDK 0.73.0 用于应用目录和 Bundle ID，签名进程内的现有原生 worker 负责对精确窗口和控件操作。删除 Calculator、TextEdit 和 QQ 的验收专用计划，以及通用旧执行回退。通用新建文稿复用目标进程真实的 New 菜单或打开面板的 New Document 按钮，并验证一个新窗口。截图需图像能力和单窗口授权。
- 旧路径删除了部分 Computer Use 回复，仍把对应用户目标带进新请求。旧操作因此在新的模型消息里表现为待处理用户指令；未匹配专用计划时还会暴露旧版桌面工具。新桌面回合只发送当前用户目标，模型只能使用当前回合的基础桌面工具，执行前按系统应用目录和原文核对目标，应用与窗口身份随任务销毁。普通聊天保留对话上下文，剔除已结束的工具请求和对应回复。模型 API 工具消息仍保持当前请求的 wire ID，界面确认使用每次独立的 ID。SSE 参数分片校验索引和 ID，停止会中断后续工具。
- 首次动作或受限 AX 共享确认会列出任务、应用、操作及数据与端点。批准后绑定进程及窗口，回合结束、拒绝、停止或 60 秒超时即失效。窗口截图按能力独立暴露，且限一次；受保护应用的私密内容、敏感页面和认证设置受到限制。System Settings 允许启动、合规窗口聚焦和显式选定的常规分类导航。Chat Studio 将桌面日志合并到可展开详情。
- Cua Driver 及 AX 移植为 MIT，附带的 UniFFI Node 运行时为 MPL-2.0。来源修订、版权和构建说明见 [第三方声明](src/computer-use/THIRD-PARTY-NOTICES.md)。

### 最终正式 Chat Studio 验收

同一个临时聊天使用原有 \`deepseek-chat\` 配置，遥测解析为 \`deepseek-flash\`。计时包含模型往返、实际工具和脚本操作授权卡的等待。

| 用例 | 模型请求 | 动作 / 观察 | 授权卡 | 耗时 | 结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| 运行中应用 | 2 | 0 / 1 | 0 | 10.26 秒 | 读取实时应用列表 |
| 打开 TextEdit | 2 | 1 / 0 | 1 | 1.04 秒 | 系统确认进程运行 |
| TextEdit 新建及输入 | 5 | 2 / 2 | 1 | 3.88 秒 | 新建后输入并精确读回 \`Hello, Character OS!\`，文稿未保存 |
| 计算器读数 | 4 | 1 / 2 | 1 | 1.84 秒 | AX 读回当前值 1，未执行按键 |
| 停止计算器任务 | 1 | 0 / 0 | 1 | 0.70 秒 | 授权卡阶段停止，随后提交过期批准没有执行 |
| QQ | 2 | 1 / 0 | 1 | 1.37 秒 | 只打开 QQ，无聊天读取和发送 |
| Finder | 2 | 1 / 0 | 1 | 0.91 秒 | 只打开 Finder |
| 拒绝 TextEdit 授权 | 1 | 0 / 0 | 1 | 0.58 秒 | 后续未执行 |
| 复杂工作流 | 0 | 0 / 0 | 0 | 0.01 秒 | 解释范围及可委托给具备能力的 Codex 环境 |

- 初次部署的 TextEdit 验收发现，原生层已验证新窗但聊天层丢弃该引用，模型重新枚举后耗尽预算。重新绑定实际新窗并缩小各轮工具列表后，在最终签名部署中用原来的自然语言请求复验通过。
- 本地脱敏检查覆盖最终验收的 25 个实际 API 请求。每个桌面请求只有一个真实用户消息，匹配最新目标，工具调用与结果 wire ID 全部对应。记录未包含 API Key、正文或原始桌面内容。同一聊天中停止计算器后，QQ 和 Finder 各只执行当前指定的打开动作。TextEdit 的原生 New 和 AX 写入路径未投递鼠标事件，打开应用可能切换前台。
- 实机 Agent Registry 已读取 Codex 和 Antigravity 状态，Telemetry 工作摘要成功调用。实机 Memory 汇总在临时聊天按既有规则被拒。81 项定向回归覆盖正常聊天 Memory、Telemetry、原生委托准备、确认和送达区分。未向 Codex 或 Antigravity 提交实际任务。未实机复验视觉模型、System Settings 分类导航、滚动、恢复窗口或输入到受保护应用。
- 最终签名部署为 \`673dc1041f87723433bd515a4d8f326567ea6f3c\`，designated requirement 一致，4 个 Helper 验证通过，启动健康检查 HTTP 200。已核对正式包内 11 个变更源码及已移除的旧引擎。聊天历史和模型文件哈希一致，电脑操作开关、Memory 人格/记忆/版本/执行记录条数一致，Telemetry 记录在原基线上随运行继续增长。

## 2026-12-04 · Computer Use v2

分支 `feature/character-computer-use-v2` 从 `0af00272` 建立，保留 Chat Studio 悬停快捷入口。Driver checkpoint 为 `5d122fc8`，执行引擎与聊天 checkpoint 为 `951ff6e7`。

### Driver 与根因

- 采用 **Cua Driver TypeScript SDK 0.73.0** 在签名后的 Electron 主进程内嵌入。SDK 负责计算器窗口、AX 控件令牌、后台点击和显示回读。macOS 原生路径负责绑定 TextEdit 新文稿、处理打开面板、编辑与窗口状态，以及 QQ 已选会话中的空草稿。QQ 采用 Cua AX 启用与等待策略的受限移植。HCU 提供批内复核和遇到不确定状态中止的设计参考。
- 本机同一计算器窗口，v1 发现加读树约 224 ms，Cua 窗口读树约 44–103 ms，25 个按钮带可执行令牌。两者都可读计算器。TextEdit 的 v1 可见窗口枚举漏过后台启动阶段，快捷键还要求窗口内已聚焦的 AX 控件。v2 可先按 AppKit 的原生「新建」菜单创建文稿，再保留并复核实际 AX 窗口身份。
- QQ 6.9.95 的同一测试窗口里，按 v1 深度和节点上限只走到带子节点的 AXWebArea，编辑器在第 16 层、第 529–544 个访问节点。直接读取焦点可识别 AXTextArea。空编辑器的 AX 值还有一个终止字符，旧判断会误报非空。v2 优先查已选窗口的当前编辑器，必要时只走角色和父节点，校验草稿值时只去掉这类末尾字符。测试未读取聊天正文，合成草稿已清除。
- Cua Driver 及移植部分为 MIT，随平台包分发的 UniFFI Node 运行时为 MPL-2.0。上游提交、版权声明、对应源码和构建说明见 [第三方声明](src/computer-use/THIRD-PARTY-NOTICES.md) 和 [Cua 原始依赖声明](src/computer-use/THIRD-PARTY-NOTICES.cua.md)。

### 任务、授权与模型

- 计算器、TextEdit、QQ 草稿使用独立任务 ID、最新用户目标、目标应用及进程窗口范围。每个任务只提交系统规划约束与本轮用户文字给模型，权限卡一次预览任务范围、本机执行及模型端点。桌面 AX 回读仅在本机执行。拒绝、用户接管或停止会拦住后续动作。默认预算为 40 个动作、55 次任务回读和 50 秒执行时间，授权等待单独计时。Chat Studio 显示可展开的实际动作记录。
- 正式 Chat Studio 保留现有 `deepseek-chat` 配置。第一次自动化因调试调用等待超时中止。在随后完成的 A–E 流程中，同一临时聊天的 5 个请求都收到供应商响应，遥测记录的实际模型为 `deepseek-flash`，约 503–807 ms。A、B、C 和拒绝用例使用经过原文校验的本地计划，停止用例的模型计划匹配。缺少当时各模型候选参数的记录，无法逐个细分差异。执行中停止和打开文件面板的补测各发出一次请求，均使用本地校验计划。原有文本模型配置足以运行这三个 AX 场景。

### 正式 Chat Studio 验收

以下时长包含模型规划和实际执行，授权等待单独计时。动作数包含应用准备。

| 用例 | 模型请求 | 动作 / 回读 | 时间 | 结果 |
| --- | ---: | ---: | ---: | --- |
| Calculator | 1 | 9 / 3 | 5.87 秒 | 先清零，按完七个键并从 AX 显示读回 8192 |
| TextEdit | 1 | 7 / 2 | 2.51 秒 | 新建未保存文稿，核对初始文字、全选、替换、最小化与恢复 |
| QQ | 1 | 2 / 1 | 0.79 秒 | 在已授权测试会话写入并回读 hello，草稿未发送，测试后清除 |
| 拒绝 / 授权时停止 | 各 1 | 各 0 / 0 | 0.81 / 0.50 秒 | 没有执行动作 |
| 执行中停止 | 1 | 2 / 2 | 1.64 秒 | 停在 2/20 个动作，稍后回读显示仍为 0 |
| TextEdit 打开文件面板 | 1 | 3 / 1 | 2.02 秒 | 在已确认存在打开文件面板时新建未保存文稿，回读 Modal recovery verified |

- A、B、C 运行在同一临时聊天中，使用三个新任务 ID，后续任务未继续前一个应用。计算器和普通 TextEdit 流程在后台完成。TextEdit 打开面板补测触发了短暂前台操作。QQ 验收预先将获准窗口置于前台，写入采用 AX。这些流程未通过全局鼠标输入执行。
- 345 项定向测试通过。任务范围、停止和私密内容隔离另外由测试覆盖。v2 独立引擎当前覆盖这三个工作流，其他应用走 v1 细粒度路径。未验证真实视觉模型、其他应用的同类工作流及 Windows。

### 部署与数据

一次 `npm run deploy:mac` 签名部署成功，原始 designated requirement 一致，4 个 Helper 校验通过，CDHash `786cbf2fe4fe32d11b476064be459fcc87c17682`，启动健康接口 HTTP 200。原辅助功能、屏幕录制仍可使用。安装包 15 个变更的源码和版权声明逐字节一致。聊天历史及模型配置校验值一致，4 条记忆相关记录、10,079 条使用记录和 4,537 条生成记录逐条保留。偏好 JSON 的整文件校验值有变化，两个电脑操作开关与部署前一致。功能分支等待用户体验验收。


## 2026-12-03 · 桌宠悬停快捷启动

- 悬停面板底部统一排列 Chat Studio、Codex、Antigravity 和工作台。保留四类额度、遥测与状态摘要。入口调用现有窗口 owner 或桌面客户端适配器。点击后先收起悬停面板，再唤起目标。桌宠原有单击和右键入口沿用原路由。
- 17 项定向测试通过。隔离 Electron 窗口使用已部署包里的悬停页和 IPC，四个按钮均由原生鼠标事件点击并成功进入相应回调。Codex `com.openai.codex` 和独立 Antigravity `com.google.antigravity` 通过正式适配器成功唤起。Chat Studio 和工作台使用隔离目标窗口核对路由。悬停窗口保持非焦点，点击后立即收起。完整的物理鼠标跨 Space 操作留待日常使用复验。
- 已执行一次 `npm run deploy:mac`，继续使用 `Character OS Local Development`。designated requirement 一致，4 个 Helper 校验通过，CDHash `17f2216d2974b226b77b68bfed13246e2add4d35`，健康接口 HTTP 200。

## 2026-12-03 · Computer Use v1

分支 `feature/character-computer-use-v1` 从 `e0146952` 建立。实现 checkpoint 为 `9343ef8b`、`c0f850a0` 和 `ef9ae037`。产品路线见 [Character OS 产品路线](docs/project/character-os-roadmap.md)。

- **能力**。桌宠聊天和 Chat Studio 共用 Computer Use Core。macOS 适配器按需枚举显示器、前台应用和可见窗口，查询位置与缩放，读取或筛选 Accessibility 树，操作控件，对目标窗口使用鼠标、键盘和纯文本剪贴板，按范围截取窗口、区域或显示器。打开文件与目录沿用文件工具，Codex 和 Antigravity 优先走原生 Agent 工具。返回结果区分已验证和待验证。
- **权限**。Settings → AI 编程工具 → 电脑操作默认关闭，可查看辅助功能和屏幕录制状态。读取界面、查看截图和可能产生副作用的操作通过聊天确认。可从任一聊天或 Settings 停止，也可在操作期间使用 ⌘⌥⇧Esc（快捷键可注册时）。每轮最多 12 步、2 分钟、2 张截图。应用或指针变化会在目标复核时中断可能冲突的输入。聊天历史只保留操作状态，桌面结果和对应回复仅在当前应用进程可见。
- **模型**。文本模型使用结构化 Accessibility 信息。截图需勾选模型配置的「模型支持图像输入」，远程端点还需打开「允许向远程模型发送截图」。每张截图的确认卡列出范围和目的端点。模型必须兼容 OpenAI 风格的工具调用和图像消息。localhost 按端点归类为回环连接，用户配置的网关是否继续转发由该网关决定。
- **实机**。使用签名的 Character OS 二进制、隔离 AppKit 窗口及本地 Mock SSE。实际核实前台应用和窗口枚举、目标 Accessibility 树、920×534 的 Retina 窗口截图。生产 ChatService 的拒绝、停止均未点击。批准动作在组合自动化中遇到前台切换和测试端点重用问题，未取得修复后整轮通过记录。使用现有激活路径修复后，独立实机验证了精确前台窗口、按钮计数从 0 到 1，以及键入并回读中英文。344 项定向测试及原 Chat Studio SSE 冒烟通过，覆盖原生 Agent、权限、历史隔离和图像消息。未实测真实远程视觉端点、多显示器、最小化窗口和每种快捷键。
- **部署**。已用 `npm run deploy:mac` 签名部署至 `/Applications/Character OS.app`，签名为 `Character OS Local Development`，designated requirement 一致，4 个 Helper 校验通过，CDHash `8f05b17446c00277c90ecdc3c93393a0a43c0302`，健康接口 HTTP 200。正式包中 20 个本轮变更的业务文件与代码一致。聊天、模型配置校验值一致，原有 4 条记忆相关记录、9,847 条用量和 4,288 条生成记录全部核对匹配。保留在功能分支，等待用户体验验收。

## 2026-12-03 · Chat Studio v1 交付

分支 `feature/character-chat-studio-v1`。接手时 HEAD 为 `6410fc3d`，工作区有 7 个待提交文件，涉及聊天和 Studio 界面收尾、Markdown 回归用例及本地部署。

- Chat Studio 与桌宠聊天共用 ChatService，支持跨窗口会话和流式同步、工具确认、停止生成、编辑分支、置顶和归档。Studio 可切换模型、查看当前会话的记忆来源、管理记忆，并提供与长期记忆隔离的临时聊天。
- 补齐 Markdown、原生 MathML、代码高亮与复制，以及 Studio 的消息操作和记忆入口。已有定向用例覆盖双窗口、消息回合、流式输出、模型和记忆隔离。本轮只检查 Git 差异、正式包内容与运行健康。
- 正式 `/Applications/Character OS.app` 中 17 个本分支变更的业务文件与交付版本逐字节一致，沿用 Antigravity 已部署的签名包。签名校验通过，Authority 为 `Character OS Local Development`，CDHash 为 `705c33f9b530c3da555f34bfb63287489230e5c5`，清理后重启健康接口 HTTP 200。
- 停止临时 Mock SSE 服务，确认端口 `18991` 无监听且验收驱动已退出。只删除绑定该端口的测试模型和带 `[CONFIRM-DEMO]` 标记的聊天。逐项核对其余 1 个模型和 14 个会话，保留一个来源未确认的空白会话。本轮没有找到可确认为 Chat Studio 验收产生的记忆，12 月 2 日的 Memory v1 记录及关联聊天保留。
- 正式 App 的交互体验、模型连接及完整实机流程由用户亲自验收。交付停在功能分支。

## 2026-12-03 · Chat Studio v1 最终验收

- 在 `bc0be716` 上完成剩余定向验收。12 项定向用例通过，另外单独复跑新增断言，确认历史搜索与切回原会话、错误会话 ID 无法停止生成、正确会话 ID 可停止且没有多发请求或重跑工具。双窗口的渲染状态、流式同步、编辑分支、模型档位、记忆隔离及原窗口生命周期使用模拟模型与窗口替身验证。
- 复用 Antigravity 的 Mock SSE 服务，通过生产流式客户端验证模型列表、工具确认取消、两轮请求计数、Markdown 样例流和中止。确认取消后执行次数为零。另用本机 Qwen 2.5 0.5B 跑一次真实请求，收到 `STUDIO-OK`，共 20 个文本片段。本轮真实请求覆盖模型流式链路，远程提供方及正式窗口内的完整交互留待人工。
- 复用原截图记录确认已有模型菜单及公式、代码、表格展示覆盖。Swift 驱动编译成功，原驱动只读枚举到 2 个可见窗口。物理输入法、触控板和正式 App 逐项交互留待用户。
- Mock 服务、Swift/Python 驱动、冒烟脚本与运行说明归档至 `test/dev/chat-studio/`。本轮两个临时服务均已停止，合成用例使用隔离数据，正式用户配置中未新增测试模型、聊天或记忆。业务文件未变更，沿用已签名正式 App，健康接口 HTTP 200。

## 2026-12-02 · Memory v1 功能分支验收

分支 `feature/character-memory-v1`。接手时工作区干净，HEAD 为 `be60bb0d`。核心修复在 `40a57ed2`，聊天标题随角色名称更新在 `acaa54b4`。

- 跨会话和模型共享本地 SQLite 人格与记忆。中文检索使用 FTS、中文切片、实体和有限的双语主题词，加上时间新鲜度、重要性、置信度和用户确认排序。浅层半衰期 7 天，深层 180 天。上下文按估算 Token 严格装入预算，默认 900、最多 8 条。
- 新安装及从未编辑过的初始设置默认仅用本地规则。只处理新完成回合，聊天回复落盘并发布后才启动提取。主动记忆、明确陈述、推测和删除抑制分开处理，同主题更新留存版本。自动巩固在启动后及常驻每 12 小时按条件归档、合并和提升层级。
- 混合提取按会话、模型和端点隔离缓存，仅发送用户片段。默认累计 3 个合格回合才尝试一次，每小时 2 次，失败也计入限制。已编辑配置沿用其保存的上限。本机生产巩固走确定性规则；可选的模型摘要器只在显式提供模型配置时运行。
- 修复全局关闭远程记忆时工具仍可读取、按 ID 改写仅本地项、远程工具回传旧修订、跨端点提取和新本地聊天历史被带到远端的问题。旧聊天记录没有来源标记，无法追溯判定。人格会随模型请求发送；直接在远程聊天输入的内容也属于该请求。
- 修复问题句误提取、推测覆盖明确陈述、第一条超预算、常驻时只巩固一次，以及 Workspace 刷新打断编辑。聊天显示保存的角色名。
- 66 项定向测试通过，覆盖 Memory、聊天、模型配置、Telemetry、额度和 Agent 工具。中文记忆页使用实际 HTML 和渲染脚本，配合内存 IPC 替身验证新增仅本地项、编辑中刷新、保存和二次确认删除。未运行完整 Electron GUI 套件。
- 真实模型使用本机已有的 Qwen 2.5 0.5B、生产流式客户端和隔离 SQLite，先在会话 A 自动提取偏好，再关闭重开库，在会话 B 正确答出「琥珀色」。最终复核共两次前台模型请求，四个流式文本片段，提取额外调用为零。测试库已清理，临时模型服务已关闭。

- 正式 App 已用 `npm run deploy:mac` 安装并重启。证书仍为 `Character OS Local Development`，designated requirement 一致，四个 Helper 校验通过，健康接口 HTTP 200。CDHash 为 `15c1fb29c5b2a706f5d40d443d3b084975344946`，安装包内本轮变更的 11 个源码文件与代码提交一致。
- 部署前的 9,240 条用量、3,645 条生成、13 个完整聊天会话及 1 条原有记忆在部署后全部核对匹配。正式 App 的 DeepSeek「测试连接」触发 macOS 钥匙串授权，等待用户操作；没有取得本轮远程模型响应。真实多工具联合调用以定向测试覆盖。等待人工验收，保留在功能分支。

## 2026-12-01 · 聊天中文候选窗专项

代码 checkpoint `22b2a814`，基线 `223f9564`。上一轮正式版在用户物理键盘验收中失败。专项目标是让真正的系统候选窗显示在聊天光标附近并处于当前可见 Space。

- **三个独立对照**：标准 BrowserWindow `87275` 的简体拼音候选窗 `87320` 在普通桌面 `1` 贴近输入位置且可见。`regular` 策略下，普通浮窗默认仍落在桌面 `1`。把浮窗 `87346` 单独加入全屏 `582` 并激活后，Chromium 取得输入上下文，候选窗 `87410` 仍只归属桌面 `1`。现有非激活面板 `87277` 在 ChatGPT 全屏 `495` 可见且拥有输入上下文，候选窗 `87292` 仍在桌面 `1`。单独激活应用仍出现同样的归属结果。隔离进程切换为 `accessory` 后，候选窗 `87414` 在全屏 `582` 可见，表明 `regular` 是本机的关键触发条件。
- **原生修复**：聊天仍复用一个窗口，保留 Workspace 的 `regular` 策略。真实组字时，确认聊天是当前键窗口且拥有 AppKit 输入上下文，然后在 `NSApp.windows` 中识别唯一、可见、未附着的 level 20 `NSPanel.ViewBridge.rendezvous` 候选窗。候选窗不在当前 Space 时，仅请求 WindowServer 加入当前用户 Space。AppKit 继续管理候选内容、位置和关闭。移除上一轮重复刷新光标坐标的分支。仅在组字期间短时等候系统通过 XPC 创建窗口，失焦、完成组字或收起立即取消。本机确认候选窗挂为子窗会影响候选窗关闭，因此采用仅加入 Space 的方式。
- **真实系统证据**：隔离 Electron 对照中，同类型候选窗 `87545` 加入全屏 `586` 后，WindowServer 记录 `on=true`，位置 `(1198, 267)`，在测试输入框下方。前台和活动 Space 保持原状。原生数字键 `1` 选出「你好」，随后候选窗消失。这是对照结果，正式聊天的紧凑、展开、切换全屏和物理选词仍需用户确认。系统缺少该原生类或 SkyLight 符号时，保留原生候选路径。未验证其他 macOS 版本和第三方输入法。
- 24 项窗口、聊天与三态面板定向测试通过。上游 Electron 的 `type: panel` 与 Chromium 文本客户端只解释键窗口和坐标查询，候选窗所在 Space 以本机 WindowServer 为准。[Electron 41 显示与聚焦源码](https://raw.githubusercontent.com/electron/electron/v41.10.4/shell/browser/native_window_mac.mm) · [Chromium 文本输入客户端](https://chromium.googlesource.com/experimental/chromium/src/+/HEAD/content/app_shim_remote_cocoa/render_widget_host_view_cocoa.mm)
- 正式 App 已通过 `npm run deploy:mac` 部署，CDHash `357857b3b0eb89c57c6e1ad71c45cd30079cc11f`。继续使用 `Character OS Local Development`，严格签名校验及四个 Helper 校验通过，designated requirement 一致，健康端点 HTTP 200。部署使用之前校验的本机 Electron 缓存，本次省去远程时间戳。数据库与用户配置沿用原目录。

## 2026-12-01 · macOS 原生焦点、输入法与悬浮

代码 checkpoint `7d6e2d84`、`b7a46bc1`，基线 `fa76fa2c`。

- **普通窗口**：正式 App 的 `Character OS-2026-12-01-174052.ips` 报告主线程 `EXC_BREAKPOINT/SIGTRAP`。调用栈从 Koffi `ForwardCallGG` 进入 `makeKeyAndOrderFront:`，AppKit 的键窗口通知又同步进入 Electron/Node/V8。Workspace 与 Settings 改由 Electron 排序、显示和激活。AppKit 原生 `isVisible` 仅用于辨别已排序但被其他 Space 遮住的窗口。桌宠的命中窗口从创建起即无键盘焦点，右键菜单宿主使用 `showInactive()`。浮层的 Electron 兼容路径统一跳过进程策略变更，Dock 协调器负责 `regular/accessory`。
- **中文输入法**：隔离的 Electron 41.10.4 探针观察到，后台伴随窗口有时已经是 `keyWindow`，Chromium 响应者仍然没有当前输入法上下文。手动编辑时可取得由 `RenderWidgetHostViewCocoa` 持有的上下文，并收到简体拼音组合开始和结束。对照的常规 `NSWindow` 加公开跨应用全屏标志后仍只归属普通桌面 1。正式聊天保留 `type: "panel"`。原生键窗口确认后才交接编辑焦点，移动或调整尺寸时只让当前文本客户端刷新候选位置。AppKit 持有输入法生命周期。[Electron 键窗口实现](https://github.com/electron/electron/blob/v41.10.4/shell/browser/native_window_mac.mm#L440-L521) · [AppKit 文本输入上下文](https://developer.apple.com/documentation/appkit/nstextinputcontext)
- **悬浮**：正式版 WindowServer 记录中，桌宠本体为 level 1500，Chrome `516` → ChatGPT `495` 切换时屏幕坐标保持 `(1521, 874)`。聊天面板为 level 3，归属 `[1, 495, 516]`，动画中随 Space 横移，切换后回到锚点。继续由 macOS 管理聊天的用户 Space 成员关系，保留系统输入法和鼠标路径。私有 SkyLight Space 继续用于桌宠与非输入浮层。最后的独立修复让 hitWin 创建后立即与桌宠本体同步，不依赖首次打开普通窗口才恢复固定层级。

### 验收

- 78 项窗口、Dock、Settings 和聊天定向测试通过。外围检查发现的 Dock 图标、旧 Agent 菜单预期及 Windows 屏幕捕获测试失败与基线一致。隔离探针开发中产生过一次开发 Electron 崩溃，正式 App 崩溃报告早于本轮探针。未运行完整 Electron GUI 测试。
- 首次签名部署后，Chrome 全屏 `516` 可从桌宠打开紧凑聊天并原地展开，窗口 `86604` 从 368×50 变为 360×800，Chrome 继续在前台。实际切换到 ChatGPT 全屏 `495` 后仍显示同一面板。通过桌宠入口从 Chrome 全屏创建原生 Workspace `86656`，桌面 `1` 落地，Character OS 在前台。一次点击切换至总览。原生最小化按钮使该窗口不可见，系统 Raise 请求复用原 ID。Workspace 的「服务与连接」显示辅助功能「已授权」。
- 最终构建用 `npm run deploy:mac` 部署，签名 `Character OS Local Development`，CDHash `494f8e00498953fd9d0addfd4d3c315561c065e7`，四个 Helper 校验通过，designated requirement 保持一致，本地健康端点 HTTP 200。部署使用已校验的 Electron 本机缓存并省去远程时间戳。应用刚启动、工作台尚未打开时，桌宠与 hitWin 均已处于 level 1500。Chrome 全屏中的系统右键菜单窗口实际出现，Chrome 仍在前台、Space 保持 `516`。
- 正式 App 候选框贴近光标、三 Space 中分别使用数字键/方向键/空格完成选词，以及长时间交替点击中红黄绿按钮是否复现异常，留给用户用物理键盘和触控板确认。隔离探针的拼音组合记录和正式版的输入焦点检查不替代该验收。

## 2026-11-30 · macOS 窗口唤起与聊天面板

代码 checkpoint `47de9085`，基线 `d6f898ce`。Workspace 与 Settings 的复用路径先恢复最小化窗口，再通过 AppKit 选定实际目标为 main/key，最后按需激活应用。旧代码先激活整个应用，再调用目标的 `show()`，该顺序会让系统先面对已有的 main/key 窗口。首次显示使用 Electron 原有的窗口激活。工作台的 BrowserWindow/BaseWindow 宿主、WebContents、页面和滚动状态保持原路径。普通窗口维持 level 0 和所在 Space 的归属。

聊天尺寸切换沿用同一 `type: "panel"`。旧路径在有普通窗口的情况下仍可能切换全应用 `regular/accessory`，并对已显示窗口重复发出 `show()` 和 `focus()`。Electron 41 的原生 NSPanel 已支持不激活应用的键盘焦点。本轮移除了聊天与策略切换的耦合，尺寸操作仅调整原窗口布局，缺少键盘焦点时请求该面板的焦点。已有跨 Space 配置和 IME 窗口级别继续使用。[Electron 41.10.4 原生窗口源码](https://github.com/electron/electron/blob/v41.10.4/shell/browser/native_window_mac.mm#L440-L478)

### 定向测试与实机记录

- 78 项窗口、Dock、Settings、聊天及原生调用顺序定向测试通过。额外运行 Dashboard 测试为 66 通过、2 失败。额度 Spark 源码断言及 Codex profile 标题的两项失败与修改前基线一致。未运行完整 Electron GUI 测试。
- 正式版复用 `Character OS Local Development`，CDHash `56d472aa234a97c1d6466cc9cbff72438765507f`。四个 Helper 校验通过，designated requirement 一致，应用健康检查 HTTP 200。部署沿用已校验的本机 Electron 缓存，本次省去远程时间戳。正式版「服务与连接」显示 macOS 辅助功能「已授权」。
- **普通桌面 1**：通过桌宠首次创建 Workspace，窗口 `83808`，level 0，仅归属 Space 1。观测到最小化后不可见，通过系统 Raise 恢复同一窗口并在 Workspace 中读取辅助功能状态。Settings 以独立 level 0 窗口 `84093` 打开，具有关闭、最小化和全屏按钮。
- **Chrome 全屏 516 和 ChatGPT 全屏 495**：窗口 `84158` 从 Chrome 的紧凑面板起，经过 ChatGPT 仍可见，返回 Chrome 后从 368×50 原地变为 360×800，展开前后 Space 均为 516，前台均为 Chrome。Chrome 中也观测到同一 ID 缩回紧凑状态，Space 仍为 516。两处全屏和普通桌面均记录了真实 Space ID 和前台应用。
- **普通桌面 1 再复验**：同一面板 ID `84158` 连续展开、缩小、再展开和收起。展开及缩小后输入框取得焦点，期间 Space 1 保持一致。中文文本通过正式聊天发送，真实模型回复「收到」。用的是中文粘贴，系统输入法候选窗未单独实测。收起后从桌宠重新打开 Workspace，创建普通窗口 `84352`。
- 中断后复核了 WindowServer 记录。11 月 30 日 20:29:29（UTC+8）从 Chrome 全屏 516 回到普通桌面 1。20:29:45、20:29:52、20:30:01 和 20:30:19 从 ChatGPT 全屏 495 回到桌面 1。每次落地时 Character OS 都在前台，复用 level 0 窗口 `84352`，Space 归属始终为 `[1]`。Chrome 和 ChatGPT 之间直接切换时，同一工作台在全屏停稳后均不可见。手动操作的点击事件未同步记录，部分回桌面轨迹只能核实窗口和前台应用变化。
- ChatGPT 495 中，Workspace `84352` 保持打开但位于桌面 1，聊天面板 `84158` 能原地打开紧凑状态并收起。自动化在 Workspace 打开时只能选中工作台，尚未可靠触达全屏上的桌宠入口。ChatGPT 全屏的展开缩小组合、桌宠入口恢复最小化工作台、从全屏首次创建工作台，以及 Settings 的跨 Space 唤起仍应单独复验。旧版两次偶发故障没有逐项复现，已确定的是上文的调用顺序和策略切换路径。
- 12 月 1 日复验已安装签名版，严格签名校验与本地 HTTP 健康检查通过，designated requirement 与部署时一致。Workspace 仍显示辅助功能「已授权」，无需重新授权。重新运行的 78 项定向测试全部通过。

## 2026-11-30 · Telemetry Query Tools

分支 `feature/character-telemetry-v1`，起点 `731be24b`。Workspace 总览和遥测页共用四项指标组件，显示今日 Token、缓存命中率、Codex 最近生成均速和 Antigravity 最近生成均速。遥测页保留 60 秒曲线、Token 消耗趋势及默认折叠的高级详情。

| 工具 | 可查询范围与口径 |
| --- | --- |
| `get_telemetry_summary` | 本地用量、缓存命中率及配对分子/分母、各来源记录口径、已埋点请求结果、最新用量、生成统计、TTFT 和当前活跃会话。 |
| `query_telemetry_history` | 今日、昨日、最近 1 分钟至最近 30 天和保留期内的自定义区间。支持分时段、累计、按 Agent 家族/客户端/模型/档位/项目/会话分组排名，以及用量记录分页。记录保留请求、步骤和累计计数增量的原有口径。 |
| `query_generation_metrics` | 支持按指标、模型及推理档位分组，并可分页看请求级有效时长和输出量。均速用可归属输出除以有效生成总时长，最高值取单次请求均速。不同来源、计时范围及准确性各自统计。当前 SSE 观测和生成中估算独立返回。Codex TTFT 按回合，Antigravity 和 Character OS 按请求。 |
| `get_work_summary` | 汇总实际活动、Agent Registry、委托台账、项目、会话、Token 消耗和当前额度。台账按派发时间筛选，并独立列出当前未结事项。任务完成依台账证据。可读任务结果和会话摘录沿用 `get_task_result` 与 `read_session_history` 的确认流程。 |

查询从现有 Core 的标准化记录读取。历史上限为最近 30 个本地日，并受用量 100,000 条、生成 20,000 条的保留上限约束。最近 7 天和 30 天以本地日历日为单位，最近 24 小时为滚动范围。自定义区间左闭右开，超出保留期的部分明确标记。生成项目归属优先使用记录字段，旧记录仅在同一会话能唯一匹配到项目时回填。空值表示未知，零表示有观测的零。不同时间覆盖、Token 子集、采集来源、计时及置信度保留在结果中。

筛选和聚合在本机执行。项目分组默认返回散列 ID，提供项目名称需要主界面明确确认。工具默认返回有界的统计、分页元数据与已观测状态。模型只在相关问题里调用，无自动数据库注入或任意 SQL 接口。任务正文和会话摘录使用单独确认。

### 正式版验收

- 已配置的 DeepSeek 通过正式聊天端完成用量和综合工作两轮自然语言验收。用量轮的步骤记录依次为 `get_telemetry_summary`、两次 `query_telemetry_history`，返回当日已记录 Token、七日 Codex 和 Antigravity 分组及最高消耗模型。该轮记录的七日数值分别为 630,337,792 和 226,644,518 Token，最高消耗模型为 `gpt-6.2-sol`。
- 工作轮实际完成 `query_generation_metrics`、`get_work_summary`，并调用既有的 Agent 状态、额度和模型目录工具。答复区分了 Codex 活动窗口、Antigravity 原生流式阶段和含 TTFT 的请求时间，再结合额度与模型可用性给出建议。项目名称或私有正文共享没有在实机请求中启用。
- 缓存和总量口径经追加复验。最终版的工具步骤中再次完成 `get_telemetry_summary`、`query_telemetry_history` 和两次 `query_generation_metrics`。模型报告了 +49,658 Token 的报告总量差额和正确的缓存配对分母。Codex 模型总输出 51.98 tok/s（224 个样本）与 Antigravity 流式阶段 130.17 tok/s（640 个样本）的主体说明正确区分计时。模型答复另有一句附注混用了 Antigravity 两种 TTFT 口径，结构化工具结果仍独立给出含 TTFT 的端到端指标和不含 TTFT 的流式阶段指标。
- 正式版遥测页已见四项指标、60 秒实时图、Token 趋势和收起的高级详情。部署前 8,384 条用量和 3,086 条生成记录逐 ID 核对全部保留。最终构建 `CDHash=984efdc7b0125bedf47a35f9c64a3c5d00789239`，签名及四个 Helper 校验通过，designated requirement 一致，本地健康检查 HTTP 200。本机部署沿用已验 SHA-256 的 Electron 缓存和 `Character OS Local Development` 证书，本次使用无远程时间戳的构建参数。
- 37 项定向测试通过，覆盖自定义区间、分组与分页、零值、请求口径、加权速度和不同 TTFT 范围、缓存配对分母、任务证据、项目名称批准与取消，以及现有聊天和遥测测试。未运行 Electron GUI 全量套件。

## 2026-11-29 · Telemetry v1.1 生成吞吐

功能分支 `feature/character-telemetry-v1` 基于 `59455828`。Codex 采集 checkpoint 为 `44a09404`，Antigravity 采集为 `666f570e`，Workspace 和桌宠摘要为 `2766622c`，准确性显示修正为 `e4fba42d`。

### 数据口径

| 数据源 | 速度和 TTFT | 覆盖边界 |
| --- | --- | --- |
| Codex Desktop / CLI rollout | `token_usage_record` 给出响应级模型输出和推理 Token。用同一响应的 `Reasoning`、`AgentMessage` 起止时间取并集，排除工具执行、用户等待与空档。正文使用 `content_token_count` 的本地分词计数，缺失时才采用文本长度估算。TTFT 来自 `task_complete.time_to_first_token_ms`，按回合展示。 | 工具参数缺少对应生成窗的响应只显示可测正文、推理子集。缺少完整计时或无法归属时留空。本机日志未见 `item_started` 或正文 delta，无逐 Token/TBT 数据。 |
| Antigravity Desktop / IDE / CLI | 只读 SQLite `conversations/*.db`，按 `gen_metadata.step_indices` 关联到唯一 `steps` 的 `PLANNER_RESPONSE`，校验两边输出数。端到端均速为总输出 ÷ 创建至生成结束（含 TTFT），流式阶段均速为总输出 ÷ 原生 `streaming_duration`（至少 150 ms 且与步骤计时吻合）。TTFT 和输出构成来自生成元数据。 | 非推理输出包含生成的工具参数。SQLite 未提供可见正文独立计时或逐字流。已完成或带真实完成时间的清理步骤可采样。CLI 目录没有本机样本。 |
| Character OS API | 本机观测 SSE 正文文本，Token 数为估算。60 秒按接收时刻画图，最近一小时展示完成请求的首末增量均速。 | 仅观测到的可见正文，不含隐藏推理和工具参数。保留原有聊天流与消费统计。 |

Workspace 提供 60 秒和 1 小时窗口，各客户端独立显示。Codex 和 Antigravity 仅按完成时间绘制实测样本，空档保持空白。会话均速按同口径的总 Token ÷ 总时长加权，峰值取可测请求峰值。悬停摘要将完成请求的速度标为「请求均速」。本机没有稳定的生成阶段进度事件可支持进行中速度估算。开始、结束、工具、等待等状态仅在存在近期事件时展示。

沿用本地 `telemetry-v1/history.sqlite`，增设独立 `generation` 表，最多 30 天及 20,000 条。既有消费记录和计算口径保留。Codex 对最近 48 小时改动的既有日志至多回读尾部 8 MiB 来补采计时，回读期间跳过消费写入。Antigravity 启动补采最近 48 小时有改动的数据库，每库至多 512 条生成记录，之后随 DB/WAL 增量读取。2 MiB 以上的原生元数据行跳过。使用响应或原生用量标识的散列去重。生成表仅保存数值、时间及最小归属元数据。

### 参考项目核查

- **Agent Speed** `1f4ee58`（MIT）从只读 SQLite 增量采集完成时间窗，每数据库约 500 ms 节流。活动期间采用近期可信的同 Agent、同模型或数据源速度估算，将估算和已完成请求分开；本轮采用本地只读数据路径和独立口径。 [SQLite 读取](https://github.com/zoefix/agent-speed/blob/1f4ee58/macos/Sources/AgentSpeedCore/Antigravity/AntigravityDatabase.swift) · [速度估算](https://github.com/zoefix/agent-speed/blob/1f4ee58/macos/Sources/AgentSpeedCore/Engine/LiveRate.swift)
- **antigravity-usage-monitor** `acf06dc`（GPL-3.0）解析 SQLite 原生字段，速度使用总输出 ÷ `finishedGeneratingAt - createdAt`，防止缓冲的工具参数令原生流式时长失真。Character OS 独立实现同口径，并把经步骤时间戳交叉校验的流式阶段单列。 [速度公式](https://github.com/yuhuan-dev/antigravity-usage-monitor/blob/acf06dc/sidecars/panel/trajectory-metrics.mjs) · [SQLite 字段](https://github.com/yuhuan-dev/antigravity-usage-monitor/blob/acf06dc/sidecars/panel/backend/cli-sqlite-reader.mjs)
- **agy-pulse** `2314ae7`（MIT）优先用插件 RPC 的原生 TTFT、流式时长和用量，页面每 2 秒刷新；仅有 transcript 时用过滤后的步骤间隔估算端到端速度，decode 留空。 [采集和公式](https://github.com/evenluo/agy-pulse/blob/2314ae7/sidecars/context-monitor/metrics.mjs)
- **Codex Statusbar** `17f0ddd`（MIT）按回合同步输出计数与推理、正文时间窗并集，使用 0.35 权重平滑并可保留上一测量。本轮仅在响应窗口可归属时采样，图表保留原始离散点。 [窗口与速度算法](https://github.com/dongyue-19/codex-statusbar/blob/17f0ddd/src/CodexStatusbar/TpsTracker.cs)
- **Codex Speed** `9022492`（MIT）从本地 OTLP 读取 provider/engine TTFT 和 TBT 直方图，并读回合 Token 指标。可选实验是仅对未来单次 Codex 启动显式设置 `--enable runtime_metrics` 与 localhost OTLP exporter；实际计时字段取决于供应商，按维度聚合的直方图无法直接恢复本机外部会话的可见增量。当前未改 Codex 配置。 [直方图解析](https://github.com/xutianyi1999/codex-speed/blob/9022492/src/metrics.rs) · [Codex OTEL 文档](https://github.com/openai/codex/blob/main/codex-rs/otel/README.md)
- **agy-token-stats** `053bcaa`（MIT）靠 transcript 的用量和文本比例估算推理份额，未提供原生生成计时。本轮使用可配对的原生计数。六个参考项目均未复制源码。 [transcript 解析](https://github.com/vikrant82/agy-token-stats/blob/053bcaa/src/agy_token_stats/parser.py)

### 本机验证

- Codex CLI `0.169.0-alpha.11.1` 的当前开发回合已用应用同一增量读取器验证。监听启动后从当前真实会话收到了两条新样本。一个可见输出样本使用本地分词的 66 tok 和 1.618 s 消息窗口，约 40.8 tok/s。该会话最近记录的回合 TTFT 为 7,800 ms。工具密集回合中另有独立的推理样本，请求无可归属的总输出窗口时保持空缺。
- Antigravity Desktop 2.35.2 的真实开发数据库得到 687 条端到端采样及原生 TTFT，其中 640 条具备通过验证的流式阶段时长。20:39:24 的真实请求有输出 288 tok（推理 43、非推理 245），请求均速 29.5 tok/s，原生流式阶段 64.9 tok/s，TTFT 5,331 ms。Desktop transcript 仅有完成步骤的创建时间和总量，顶层 `annotations/*.pbtxt` 本机样本只有标题及查看时间。定向测试验证读取已有 WAL、后续提交可见、镜像去重及短窗拒绝。
- 正式版 Workspace 已见 Codex 最近 60 秒内的请求点，Antigravity 60 秒窗无新样本、切换一小时可见真实请求点及 5,331 ms TTFT。修正标注后在最终签名版复验了 29.5 tok/s 请求均速与 64.9 tok/s 原生流式阶段。验收期间已有 Antigravity 会话处于空闲，未额外发起模型请求，也未重复跑 Character OS API 实机调用。活跃 Antigravity WAL 更新、API SSE 与悬停速度摘要的数据层本轮以定向测试覆盖。
- 部署前的 3,378 条消耗记录全部保留。最终复验时生成表有 707 条 Codex 采样和 687 条 Antigravity 采样，消耗表有 3,535 条记录。最终构建 `CDHash=98268f612232f89eeed5adb6ebf4705442b3c84b`，复用 `Character OS Local Development`，签名及四个 Helper 通过，designated requirement 一致，正式 App 启动及本地健康检查 HTTP 200。
- `node --test test/character-telemetry.test.js test/character-chat.test.js` 共 17 项通过，另通过 renderer 语法检查和 `git diff --check`。没有运行 Electron GUI 测试套件。

## 最新轮次（2026-11-29 20:37 · Workspace 窗口行为与 Telemetry 可视化完善）

分支 `feature/character-telemetry-v1`，在 `509bdcf9` 基础上新增 4 个模块化 checkpoint（`cfc2d011` → `58e75a72`），不带环境变量直接 `npm run deploy:mac` 自动复用 `Character OS Local Development` 证书部署正式版 `/Applications/Character OS.app`（`CDHash=66bc8b73cd856e8897cc656e094b01d0a8c93aec`，4 个 Helper 校验通过，Designated Requirement 与前两版完全一致）。

### 1. 真实实机通过（正式签名 `/Applications/Character OS.app`）

| 模块 | 实机验证结果 |
| --- | --- |
| **Workspace / Settings 原生普通窗口行为** | 新增 `applyOrdinaryMacWindowBehavior`（`Managed \| ParticipatesInCycle \| FullScreenPrimary`，`level=0`，显式清除 `CanJoinAllSpaces / FullScreenAuxiliary / MoveToActiveSpace / Stationary`）；移除后台周期性 `setThirdPartyFullscreenSpace` 切换，普通窗口存在期间持续保持 `regular` 策略参与 Dock / Mission Control / Window 菜单；创建前先晋升 `regular` 并在刚由 `accessory` 切换时等待 WindowServer 生效（`~120ms`）后再 `app.focus({ steal: true })` + `show()`。<br>- **TextEdit 全屏 Space (`id=484`) 实机验证**：点击桌宠唤起伴随式聊天面板停留在全屏 Space 内且输入框获得 key 焦点；收起聊天后仍停留在全屏 Space；从全屏 Space 主动打开 Workspace 时不再先悬浮于全屏应用上方，平滑原生切换至普通桌面 Space `id=1` |
| **Workspace 页面与遥测状态持久化** | 新增 `src/workspace-ui-state.js` 原子持久化至 `~/Library/Application Support/Character OS/workspace-ui-state.json`（并修复桌宠悬停「工作台」按钮不再强行传 `"overview"`）。实机验证：<br>- 完整退出并重启正式 App 后，打开 Workspace 自动恢复上次页面（`telemetry`）、时间范围（`7d`）、统计模式（`cumulative`）与客户端筛选（`antigravity-desktop`）；<br>- 点击原生红色关闭按钮关闭 Workspace 并重新打开后，精准恢复 `view=telemetry`、`scrollTop=260`、`range=7d`、`chartMode=cumulative` 与筛选条件 |
| **Telemetry 坐标轴、悬停 Tooltip、口径与概览重排** | 1. **概览 4 大核心 KPI 重排**：`今日累计 Token`、`最近一次请求`、`区间平均消耗速率 (i)`、`活跃会话`；实时可见输出速度与最近 60 秒曲线移至独立「实时可见输出吞吐」区域（保留 Codex 单次生成平均输出速度于 Agent 明细）。<br>2. **坐标轴与标题**：SVG 图表支持 4–6 档整洁 Y 轴主刻度（`K/M/B` 紧凑单位）与横向网格线，X 轴按区间与窗口宽度动态排布（`1h` 每 10 分钟、`1d` 每 3 小时、`7d` 每日 `11/23–11/29`），实测全区间 `xOverlap=false`；图表顶部明确标出 `纵轴单位`、`峰值单桶 / 区间累计`、`纵轴上界`，累计模式改用面积折线图 + 悬停十字准星。<br>3. **交互式悬停 Tooltip**：悬停柱形或累计数据点实时展示精确时间桶/截至时间、总 Token、非缓存输入、缓存输入、输出、推理 Token（可用时）与请求数，明确区分无记录时段与 0 消耗且不重复计入子集。<br>4. **区间平均消耗速率（`tok/min`）**：核实并统一公式为「选定区间已记录总 Token ÷ 实际已流逝分钟数」（`core.js` 按 `effectiveEndAt - startAt` 计算，未来小时不计入分母且累计曲线止于当前时段），`ⓘ` 悬浮卡片完整展示实时分子/分母公式、包含字段、当前未结束时段与数据覆盖说明 |
| **悬停面板 Codex / Antigravity 独立遥测摘要** | 保留 4 类额度与 3 个快捷入口（不恢复额度环），`hoverSnapshot` 与 `pet-halo-renderer` 拆分为 Codex 与 Antigravity 两行独立摘要（空闲仍保留模型、最近请求 Token、`本端今日` 与更新时间），下方以 `全平台今日累计` 明确区分总计，Character OS 流式时额外展示顶部实时 `tok/s` 条。实机截图核验：窗口高度 `262px / 270px` 零裁剪，同时显示 `Codex · gpt-6.2-sol · 38分钟前 · 最近 49.8k tok · 本端今日 127.97M tok`、`Antigravity · gemini-4-neon-xhigh · 2分钟前 · 最近 437.9k tok · 本端今日 116.84M tok` 与 `全平台今日累计 244.87M tok` |
| **Accessibility 跨版本保留** | 第 3 次连续签名构建（新 `CDHash=66bc8b73...`）在独立 LaunchServices 进程（`ppid=1`）下，未做任何重新授权直接通过 `Accessibility: authorized / trusted: true / disagreement: false` |

### 2. 仅通过自动化测试

- 9 组定向 Node 单测共 **91/91 项通过**（含新增 [workspace-ui-state.test.js](file:///Users/cjy/projects/character-os/test/workspace-ui-state.test.js) 及更新的 [mac-dock-visibility.test.js](file:///Users/cjy/projects/character-os/test/mac-dock-visibility.test.js)、[character-telemetry.test.js](file:///Users/cjy/projects/character-os/test/character-telemetry.test.js)）；遵循约束未运行全量 Electron GUI 测试套件。

### 3. 尚未验收

- 未在另一台独立 Mac 上做跨设备安装与 Gatekeeper 验证。
- 本机暂无 Antigravity CLI（`~/.gemini/antigravity-cli/brain`）真实生成日志。
- 未用真实物理鼠标在多显示器间拖放 Workspace 后验证跨屏坐标恢复（主屏关闭重开尺寸与滚动恢复已实测）。

### 4. 客观平台限制

- Codex / Antigravity 仍不提供无侵入实时可见输出流，仅展示原生消耗趋势与已完成消息平均速率（Codex），实时 `tok/s` 诚实标示不可用。
- `Character OS Local Development` 仅限本机开发与权限保留，未经 Apple Developer ID 签名与公证；内置角色素材受 `assets/LICENSE` 约束。

---

## 上一轮（2026-11-29 晚 · Antigravity 接手收口）

分支 `feature/character-telemetry-v1`，起点 `5bb29ea3`（保留 Codex 全部既有提交与用户数据），本轮完成 6 个功能 checkpoint（`746358db` → `409db03f`）并连续部署两次真实签名版 `/Applications/Character OS.app`。

### 1. 真实实机通过（正式签名 `/Applications/Character OS.app`）

| 验收项 | 实机证据 |
| --- | --- |
| **P0-1 伴随式聊天面板跨 Space 悬浮** | `type: "panel"`（`ElectronNSPanel`）+ 伴随态临时降级 `activationPolicy="accessory"` + 1s 第三方全屏 Space 跟踪，与 Workspace/Settings 普通窗口严格解耦。实机在 Workspace 保持开启状态下进入真实 TextEdit 全屏 Space（`id=379, type=4`），点击桌宠唤起聊天停留在全屏 Space 内未跳回桌面，输入框获得 key 焦点并正常输入中文（`全屏悬浮输入测试`），失焦保持可见，重新聚焦仍在全屏 Space；Workspace 全程保持标准 macOS 原生窗口 |
| **P0-2 本地稳定签名与连续双次部署** | 复用本机既有证书 `Character OS Local Development`（`6CD2596CC0D6A6989A634057A007F427EED6FE60`），持久化配置写入仓库外 `~/.config/character-os/local-signing.json`（不入 Git）。<br>- **Build #1**（显式传 `CHARACTER_OS_SIGN_IDENTITY`）：`CDHash=c980bd28792bf93293310be2af5fe3e4ee9a1fc2`，`Timestamp=17:42:55`，4 个 Helper 全部校验通过；用户在系统设置移除旧 Ad-hoc 条目并重新添加 `/Applications/Character OS.app` 一次后，独立 LaunchServices 进程（`ppid=1, coalition=21886`）确认 `Accessibility: authorized`，Codex（8 会话）/ Antigravity（9 会话）AX 正常。<br>- **Build #2**（**不传环境变量**直接 `npm run deploy:mac`，含 `409db03f` 修复）：自动读取本地配置完成签名，`CDHash=c5b073db22d324cbf1c436b9b1d02be4d2b4758d`，`Timestamp=19:09:18`，4 个 Helper 校验通过；**两次构建 Bundle ID 与 Designated Requirement 完全一致**（`designated => identifier "ai.junyuchen.characteros" and certificate leaf = H"6cd2596cc0d6a6989a634057a007f427eed6fe60"`）。在用户**未重新授权**前提下，独立 LaunchServices 进程（`ppid=1, coalition=21989`）`Accessibility` 保持 `authorized / trusted: true / disagreement: false`，Codex 与 Antigravity AX 立即可用 |
| **P0-3 聊天全链路流式输出** | 新增 `chat:stream` 增量补丁通道（首字/状态切换 0ms 立即推送，后续 32ms 合并）与 `backgroundThrottling: false`，区分 `waiting` / `reasoning` / `tool-calling` / `tool-running` / `answering`。实机完成 3 项验证：<br>1. **16.0s 长文本回复**（4,184 字）：SSE 首字 `654ms` → IPC 首推 `0ms` 延迟，2,222 条 SSE delta → 354 次 IPC 推送 → 353 次增量渲染（IPC→Renderer 延迟 `0–1ms`）；<br>2. **多工具只读对话**：依次执行 `get_quota` 与 `list_agent_sessions`，完整展示「等待首个输出 → 前置正文 → 正在准备工具调用 → 工具完成 → 等待模型继续输出 → 增量流式总结（875 字 / 57 次 patch）」；<br>3. **生成中切换 Finder 再返回**：失焦期间（`hasFocus: false`）正文从 214 字持续推进到 958 字（22 → 90 次 patch），返回后无卡顿衔接完成 |
| **P0-4 Workspace 动态遥测与 Token 消耗趋势** | 新增 `1m / 1h / 1d / 7d / 30d` 消耗趋势、`分时段消耗 / 累计消耗` 切换、会话筛选、`tok/min` 已完成请求聚合速率与 `tok/s` 实时可见流严格区分、事件驱动推送（450ms 合并）+ 活跃 1s / 空闲 10s 自适应刷新。实机确认：DeepSeek 流式期间 60 秒实时曲线连续攀升（`132.4 → 197.3 tok/s`，15 个非零秒桶连续推进）；空闲/非流式明确标示 Codex / Antigravity 实时 `tok/s` 不可用；Build #2 修复切走窗口时误显「遥测暂不可用。」（`statusHidden: true`） |
| **P0-5 桌宠悬停遥测摘要** | 保留原有 4 类额度（未恢复额度环），下方展示紧凑遥测摘要（即使无实时 TPS 也显示最近请求与今日累计）。实机确认：窗口尺寸无裁剪，Antigravity 活跃时显示 `Antigravity · gemini-4-neon-xhigh · 最近 96.9k tok · 今日 212.72M tok`；Character OS 流式时优先切换显示 `Character OS · deepseek-chat · +1 · ≈132.4 tok/s · 最近 9,465 tok · 今日 213.95M tok`。Build #2 修复悬停面板 `pet-halo:hover-surface` IPC 通道 |
| **P1 Antigravity 实时增量采集** | 以本轮真实 Antigravity Desktop 会话（`af946aa7-0a48-45fd-b507-9e9d797b5c98`）实机验证：SQLite 记录从 3,040 增量增长至 3,198（`antigravity-desktop` 从 1,107 增至 1,181，当前会话增量入库 163 步、43.98M tok、最新步骤 19:13:16 秒级可见），模型 `gemini-4-neon-xhigh` 与档位 `xhigh` 识别准确，全库 `total=3198 / uniq=3198` 零跨客户端镜像重复（未见 `antigravity-ide` 重复记录；`~/.gemini/antigravity-cli/brain` 当前为空目录） |

### 2. 仅通过自动化测试

- 9 组定向测试共 92 项全部通过（`mac-dock-visibility`、`phase-a-window-quota`、`settings-window`、`mac-window`、`character-chat`、`personal-agent-core`、`chat-model-profiles`、`character-telemetry`、`macos-alpha-packaging`），覆盖伴随态策略切换、多轮工具流式补丁、无数据与真实零消耗区分、本地签名配置持久化及原子回滚。
- 依据执行原则，未在沙箱内运行全量 Electron GUI 测试套件以避免重复触发 macOS `HIServices` 崩溃弹窗。

### 3. 尚未验收

- 未在另一台独立 Mac 上执行跨设备迁移或 Gatekeeper 验证。
- Antigravity CLI（`~/.gemini/antigravity-cli/brain`）在本机暂无真实生成会话日志，未单独对 CLI 生成日志做增量实测。
- 未用鼠标长距离物理拖拽桌宠并在多显示器/中文输入法候选框弹出状态下做逐帧视觉录屏验收（全屏 Space 下输入框中文写入已实测）。

### 4. 客观平台限制

- **Codex / Antigravity 实时可见输出 `tok/s`**：两客户端当前均不暴露无侵入实时可见输出流，页面与悬停摘要严格标示不可用，仅展示基于已完成请求原生计数的消费趋势与速率（`tok/min`）。
- **Keychain 跨版本读取**：从 Ad-hoc 切到 `Character OS Local Development` 后首次读取需批准系统钥匙串提示；Build #2 换版后首次 `listModels` 解密耗时 `17.4s`（用户放行系统钥匙串访问提示后解密成功，无需重新输入 API Key）。在非 Apple Developer ID 的自签名证书场景下，macOS 传统登录钥匙串对新 CDHash 仍可能弹一次访问确认，属系统安全策略限制。
- **签名与公证范围**：`Character OS Local Development` 仅适用于本机个人开发与权限保留，未经 Apple Developer ID 签名与公证，不可用于公开发行；内置桌宠角色素材仍受 `assets/LICENSE` 限制。

---

## 前一轮（2026-11-29 下午 · Codex 阶段）

分支 `feature/character-telemetry-v1`，本轮起点 `496c5e45`。本轮保留现有聊天、委托、额度和遥测数据，部署仍使用 `npm run deploy:mac`。

## 修复与实机结果

| 模块 | 结果 |
| --- | --- |
| Electron 崩溃 | 11 月 29 日 14:32–14:42 的 26 份报告对应仓库的 Electron 测试子进程。主线程在 HIServices 注册 AppKit 应用时 `SIGABRT`，与三次完整测试重合。11 月 28 日另有一份开发版 Koffi Worker 崩溃，对应已有修复 `a656060d`。本轮完整测试和部署后未发现新增 Electron 或正式应用报告 |
| 测试隔离 | 本机 `npm test` 保留 Node 测试。macOS 原生 GUI fixture 从已登录桌面的终端运行 `npm run test:mac-gui`，串行使用临时 profile。CI 继续覆盖原生 fixture。部署只匹配正式应用和常规开发入口 |
| Workspace / Settings | 恢复原生标题栏、黄绿红按钮及系统窗口生命周期。实机进入并退出 Workspace 全屏，操作 Settings 最小化并从系统 Window 菜单回到 Settings 和 Workspace。仍有普通窗口（含最小化）时保留 Dock 和正常应用激活策略。Finder 失焦后的可见性、Mission Control 跨 Space、拖动和缩放未逐项完成实机测试 |
| Accessibility | 区分实际未授权、暂不可检测、Worker 不可用和目标界面不可访问。应用直接检查当前进程的 trust，确认持续的 false 才提示授权，保留新鲜的 Worker 反证。部署前后实测指定要求从 `17c2d3ae…` 变为 `f20874cc…`，正式 App 显示需要授权。本机没有可用代码签名证书，稳定签名跨部署保留授权尚未实测 |
| 流式聊天 | 快照与渲染刷新期间不读 Keychain。真实 DeepSeek（返回模型 `deepseek-flash`）实测生成中出现增量，最后正常落成完整消息，未出现钥匙串弹窗。首个有效输出 454 ms，请求 1,232 ms，原生 3,398 输入、3,200 缓存、106 输出、3,504 总量 |
| 真实委托 | 从 Character OS 确认卡向已有 Codex 验收会话后台投递单条无工具、无文件修改的验收消息。任务从 `delivered` 到 `completed`，收到预期验收标记。委托的三轮模型请求分别入库 |
| Telemetry | Workspace 实机显示更新中的 Codex 计数、可读取的 Antigravity 历史、真实 DeepSeek usage，以及 60 秒可见输出峰值 101.3 tok/s（标注估算）。当前 Codex / Antigravity 实时可见输出保持不可用。桌宠悬停实显未捕捉到，Antigravity 未额外发送真实模型请求 |
| 本机开销 | 正式应用主进程两次观察约 0.1%–2.6% CPU、240–246 MiB RSS。遥测主库约 2.1 MiB，该时刻 WAL 约 452 KiB。这些是现场样本，缺少关闭遥测的同场景对照 |
| 正式部署 | 安装 `/Applications/Character OS.app`，签名校验和本地端口健康检查通过。当前构建仍采用 Ad-hoc 签名 |

## 测试与剩余限制

- 137 项定向测试通过。完整套件 16,301 项，15,863 通过、311 失败、17 取消、110 跳过。按测试名称对比本轮起点，无新增失败。11 个 GUI fixture 已移到独立的本机运行方式；聊天配置换端点的旧测试修正为更新同一 profile。
- 历史失败集中在旧 Settings DOM 契约、已裁剪或变更的 Mobile Preview / DeepSeek Harness / OpenCode 分支功能，以及本环境受限的 loopback、子进程和 GUI 启动。也有旧额度头部和窗口策略断言。正式版四类额度、聊天、委托和遥测均有实机证据；历史失败仍保留在测试套件。
- 当前可见曲线使用 SSE 文本估算。真实请求未返回推理 token 拆分，字段保持空值。首次生成、流中工具回合和尾帧回归已覆盖；收起、切会话和停止由定向测试覆盖。
- 证书方案及诊断证据见 [macOS 稳定性记录](docs/project/macos-stability.md)。下一次用户批准证书方案并配置有效身份后，需要用同一证书连续部署两次，核对 designated requirement 和正式 App 的 Accessibility 授权。

## 上一阶段 · Character Telemetry v1

分支 `feature/character-telemetry-v1` 基于 `main` 的 `591e6c8f`（`v0.1.0-alpha.1`）。六个 Git checkpoint 依次覆盖数据源与核心、Codex、模型 API、Antigravity、界面、持久化与验收。

## 已交付

- Workspace 新增遥测页，包含实时概览、60 秒可见输出曲线、Agent 明细、今日 / 7 天 / 30 天历史，以及客户端、模型、推理档位、项目筛选。
- 桌宠悬停保留四类额度。运行中的 Agent 有最新原生消耗或可见输出样本时，才显示紧凑摘要。通用设置提供悬停遥测开关。
- SQLite 保存在正式应用数据目录的 `telemetry-v1/history.sqlite`，上限为最近 30 个本机日或 100,000 条用量与计时记录。每批记录和文件游标一起提交。存储包含计数、时间和归属元数据，采集过程中没有网络上报。
- 数据口径和已验证版本见 [Character Telemetry](docs/project/character-telemetry.md)。

## 数据源口径

| 数据源 | 原生计数和本地测量 | 估算 | 暂不可用 |
| --- | --- | --- | --- |
| Codex | 支持 Desktop / CLI 本地 rollout 的输入、缓存、输出、推理和总 Token。缓存命中率由已知分子分母计算。有记录时展示窗口和回合 TTFT | 用最近一次请求量估算上下文占用，有消息时序时估算已完成消息的平均可见输出速率 | 当前本机第三方会话的实时可见流。已安装 App Server 协议有相关通知，但没有无需接管现有会话的订阅入口 |
| Antigravity | Desktop 2.35.2 和 IDE 2.9.0 的日志可获取未缓存输入、缓存读取和输出。合成总输入、总量与命中率。模型、推理档位依日志字段 | 无 | 本机样本中的推理拆分、窗口上限与占用率、TTFT、实时及平均可见吞吐。CLI 1.5.18 已安装，未发现可用于验收的 CLI 生成日志 |
| Character OS 模型 API | 支持请求开始、结束、首个有效输出、成功、失败、取消、重试和独立工具回合计数。真实 Token 字段取决于服务商返回的 usage | 可见 SSE 文本近似换算 Token，计算实时与平均吞吐 | 缺少 usage 时的 Token 字段、供应商未提供的上下文窗口和模型内部推理速率 |

## 2026-11-29 macOS 验收

| 检查 | 结果 |
| --- | --- |
| Codex Desktop 真实开发会话 | 持续写入，无额外 Codex 调用。抽查 4 个会话的 108 条原始 request usage，输入、缓存、输出、推理、总数及时间戳全部一致。重启后仍有新记录入库 |
| Antigravity Desktop / IDE | 1,018 个唯一生成步骤的原生计数全部一致，去掉 467 条跨客户端镜像 |
| 持久化 | 正式应用换版重启前抽取的 20 条历史记录全部可读。重新启动后健康接口返回 HTTP 200 |
| Workspace 与额度 | 正式版 GUI 确认遥测导航、真实 Agent 数据、缺失状态、30 天趋势和四个筛选入口。总览照常展示四类额度，通用设置出现悬停遥测开关 |
| 聊天及工具链 | 定向测试验证 SSE 用量与可见输出分开计量、工具回合、重试和取消。正式版模型面板触发 macOS Keychain 授权等待，实机 API 请求与可见曲线仍待验证。未重发真实 Agent 委托任务 |
| 自动化 | 39 项定向测试全部通过。完整套件为 15,858 通过、323 失败、17 取消、99 跳过，基线有 324 项失败。按测试名称比对无新增失败 |
| 部署 | `npm run deploy:mac` 成功安装 `/Applications/Character OS.app` 并完成签名与本地健康检查，沿用现有用户数据目录 |

## 上一阶段 · macOS App Alpha

分支 `feature/macos-alpha-packaging`（基于 `feature/agent-orchestrator-v1` `a178fe93`）。

## 本轮完成内容

- **独立 macOS App 封装（Apple Silicon `arm64`）**：
  - 应用名 `Character OS`（`Character OS.app`），Bundle ID `ai.junyuchen.characteros`，版本 `0.1.0-alpha.1`。
  - 纯代码生成独立临时应用图标（`scripts/generate-character-os-icon.js` → `assets/character-os-icon.icns` / `.png` / `character-os-dock.png`）。
  - 复用 `electron-builder` 构建链，提供日常快速本地部署命令 `npm run deploy:mac`（`scripts/deploy-mac.js`：dir-only 快速构建 arm64 `.app`、校验后再停旧版及开发实例、原子替换 `/Applications/Character OS.app`、自动启动并校验 `127.0.0.1:23333/state`、失败自动回滚旧版），同时保留完整 DMG/ZIP 构建命令 `npm run build:mac:arm64` / `npm run build:mac:alpha` 与 `npm start` 开发模式；`publish: null` 暂不启用自动更新；预留 `build/entitlements.mac.plist` 供后续 Developer ID 签名与公证使用。
- **独立数据目录与安全迁移（`src/user-data-migration.js`）**：
  - 正式版 `Character OS.app` 使用独立目录 `~/Library/Application Support/Character OS/`（开发版 `npm start` 仍保留在 `~/Library/Application Support/clawd-on-desk/`，绝不修改或删除旧数据）。
  - 首次启动先创建完整回滚备份（`migration-backups/<timestamp>/`，含旧数据与 `~/.clawd/account-quota.json` 快照及 `manifest.json`），再迁移 `clawd-prefs.json`、`chat/model.json`、`chat/history.json`、`chat/delegations.json`、`chat/panel-state.json`、`chat/antigravity-model-cache.json`、`gemini-quota-sync.json` 与 `themes/`，并写入 `migration-v1.json` 幂等回执。
  - **Keychain / `safeStorage` 安全处理**：绝不明文导出密钥；检测到旧开发版加密密钥无法被新应用身份解密时，保留全部模型配置并在界面清晰提示重新输入一次 API Key（`src/chat-window.js`、`src/chat-renderer.js`）。
- **脱离终端运行的打包适配**：
  - `src/mac-env.js` 在启动最早期补齐 macOS Finder/Spotlight 缺失的 `PATH`（Homebrew、`/usr/local/bin`、`~/.gemini/bin`、`ChatGPT.app`/`Codex.app` 内置 `codex`、nvm 等），零阻塞 shell 启动。
  - 将 `src/agent-integration/**/*` 与 `src/antigravity-usage-worker.js` 加入 `asarUnpack`，并在 `platform-adapter.js` 与 `antigravity-usage-reader.js` 中显式解析 `app.asar.unpacked` 物理路径，确保原生 Koffi Worker 稳定运行。
  - `src/chrome-extension-sync.js` 自动将内置 Chrome Gemini 额度扩展同步到永久目录 `~/Library/Application Support/Character OS/extensions/gemini-quota/`，并在 **设置 → 数据** 提供一键打开入口，脱离源码仓库路径。
  - 菜单栏与右键菜单新增「重新启动 / Restart」，主进程增加未捕获异常日志与原生错误弹窗保护；Workspace 辅助功能卡片补充正式版首次授权提示。
- **安装与构建文档**：见 [docs/guides/macos-alpha-build.md](docs/guides/macos-alpha-build.md)。

## 实机验收摘要（`/Applications/Character OS.app`）

| 验收项 | 结果 |
| --- | --- |
| 原生包审计（`npm run audit:native-package`） | `darwin-arm64` 16/16 二进制全为 arm64 Mach-O，0 错误，Koffi 外来架构已裁剪（节省 25.3 MB） |
| 打包版 Koffi 原生冒烟测试 | `ok: true`，直接从 `app.asar.unpacked/.../darwin_arm64/koffi.node` 加载并完成 AppKit 原生调用 |
| DMG 校验与签名校验 | `dist/Character-OS-0.1.0-alpha.1-arm64.dmg`（129 MB）CRC32 校验 VALID；`/Applications/Character OS.app` `codesign --verify` 通过（Ad-hoc） |
| Finder/Spotlight 启动与单实例 | `/usr/bin/open -a "/Applications/Character OS.app"` 脱离终端独立运行；Spotlight 索引命中；`open -n` 保持单实例 PID 不变 |
| 数据迁移与退出重启持久化 | 6 项核心用户数据全部迁移至 `~/Library/Application Support/Character OS/`（含 4 条聊天历史与全部设置），回滚备份完整，旧 `clawd-on-desk` 零改动；退出并重新启动后健康检查 `200` 且数据完整保留 |
| Finder 最小 PATH 环境实测 | 补齐后正确定位 `codex`（ChatGPT.app）、`agy`（`~/.gemini/bin/agy`）、Homebrew 与 Spotlight `mdfind` 文件搜索；Chrome 扩展已同步至独立目录；主进程错误日志为空 |
| 单元测试 | `macos-alpha-packaging`、`phase-a-window-quota`、`agent-integration-v2`、`quota-cli-browser`、`menu-autostart`、`settings-i18n` 共 30 项定向测试全通过 |

## 已知限制

- 当前采用本机 Ad-hoc 临时签名（无 Apple Developer ID），未做 Apple 公证，仅限本机个人使用；每次重新打包覆盖 `/Applications/Character OS.app` 后需在系统辅助功能列表中重新勾选。
- 首次从开发版切换到正式版时，因 macOS 系统钥匙串应用身份隔离，需在模型配置中重新输入一次 API Key，以及在系统设置中为 `/Applications/Character OS.app` 单独授予一次辅助功能权限。
- 内置桌宠主题角色素材受 `assets/LICENSE` 限制，仅限个人使用，替换为原创角色前不得公开发行安装包。
