# MAS Phase 3 · Society Engine 与独立审计

沿用 `feature/character-mas-runtime-v1`，基线 `7d3386e0`。最高标准是[从手机一句目标到自主交付](character-os-roadmap.md)。本阶段提供本机可显式调用的讨论、验证与组织协作接口。沿用 [Phase 1](mas-runtime-phase-1.md) 与 [Phase 2](mas-runtime-phase-2.md) 的模型绑定、SQLite、调度、授权与原生适配器。未改动普通聊天、正式 UI、移动端和部署。

## 研究如何影响设计

| 依据 | 本轮取舍 |
| --- | --- |
| [Du 等，多智能体辩论](https://arxiv.org/abs/2305.14325) · [代码](https://github.com/composable-models/llm_multiagent_debate) | 先独立作答，再交换可定位的主张、反例和回应。保留错误与少数意见。原论文的任务收益不能泛化到工程验收。 |
| [Generative Agents](https://arxiv.org/abs/2304.03442) · [实现](https://github.com/joonspk-research/generative_agents) | 借鉴观察、局部记忆和反思。短期私有状态和可发布的判断分开，整段讨论不会写入长期记忆。行为可信度与事实准确率分开评估。 |
| [Sparse Communication Topology](https://arxiv.org/abs/2406.11776) | 有争议的邻居、上一轮来信、局部小组和按需跨组构成候选边。全体通信可显式启用。未对图结构做学习或全局优化。 |
| [MAST，2025](https://arxiv.org/abs/2503.13657) | 对应系统设计、智能体错位和验证失效，分别保留预算和任务依赖、消息因果链与实际检查记录。实测中计划拒绝、审计算错和原生自修都分别留痕。 |
| [Demystifying Multi-Agent Debate，2026](https://arxiv.org/abs/2601.19921) · [DISSENT，2026 预印本](https://arxiv.org/abs/2612.03780) | 初始观点多样性、从众与停止条件是独立变量。比较证据到来前后的判断，重复论点和无新证据时停止。未赋予自报置信度客观权重，也没有复现论文的统计结论。 |

## 宿主契约

在 `createMasRuntime` 注册 `recipes: {organization: organizationRecipe}`、`tools: {society: societyTool(validators), "organization-check": organizationTool(verifiers)}`，继续使用同一已选模型、档位及 Telemetry。参见 [内部实验入口](../../scripts/mas-experiment.js)、[原生宿主](../../scripts/mas-native-experiment.js) 和 [测试](../../test/mas-society.test.js)。

- [organization.js](../../src/mas/organization.js) 的 `createDeliberation(runtime, options)` 驱动独立讨论，`createOrganization(runtime, options)` 在 `options.input.deliberation` 存在时启动混合项目。参数沿用 `projectId/model/caseId/limits/input`。默认在根工作集完成后发起审查。设置 `stage: "before-plan"` 可先做理论、风险或设计咨询，已核验的决策成为规划依赖，项目最终仍由原组织验证器验收。两种模式在同一项目运行内共享任务图、期限和预算。未配置讨论时沿用原路径。
- [society.js](../../src/mas/society.js) 负责会话与调度。[deliberation.js](../../src/mas/deliberation.js) 负责策略、消息、主张、发现与决策。宿主按任务的材料和审计维度生成初始 `participants`，每人有 `role/mission/brief/group/invite/request`。同一任务可覆盖多个维度。首轮建立独立实例，提交屏障前无人看到他人答案。私有简报经本实例的工作状态进入首轮，后续只保留自己的短记、先前判断和显式上下文。主持为可信调度逻辑，不代答。
- `protocols` 组合 `independent/debate/peer-review/adversarial/synthesis`。独立判断为共同起点。审计至少两人，反例搜索叠加在分析任务上。综合者为单独实例，只读公开主张和共享材料。技术比较要求关注约束、代价、风险、性能和可验证性。开放问题可用 `values: true` 保留条件性方案。事实问题建议声明有限的 `choices`，只在答案值变化时记修订。开放文本还需明确声明改变了判断。
- `topology` 支持 `central/direct/plenary/panels`。独立审查可关闭横向边。定向模式优先争议和来信，分组模式仅在明确允许 `crossGroup` 且答案不同才扩展。参与者可请求证据、质疑、反例、回应、定向复核、发布修订或异议。系统校验接收人、目标主张、消息引用与证据 ID。消息按轮冻结，回应订阅确切消息 ID。广播只到已连接的有效成员，私有笔记不自动随消息传递。参与者主动写进公开内容的资料仍可能披露，宿主须预先裁剪可交给模型的材料。
- 主持按邀请生成局部问题和专家实例，可退出或替换。新专家只获公共材料、所属问题与受限能力，没有邀请或请求执行权限。独立问题可并行，最终合并到父问题的证据和决策。当前用原议题的答案空间，未提供任意递归的独立子项目。退场清理私有状态及通信边，退还未使用的局部额度，实例总数仍受硬上限限制。
- `validators[validator]` 是宿主注册的可信能力。异步 `read(input, signal)` 返回 `{evidence:[{id,kind,source,text,artifact?}]}`。材料区分观察、计算、外部陈述、假设、判断与推断。仅将准许共享的快照交给参与者。异步 `check(input, signal)` 从原始资料独立复算，返回 `{facts:[{answer,source,detail}],artifacts?,artifact?,replaceTask?,unavailable?}`。文件引用含 `locator/digest`，限定在 `verifyPaths`，复验必须回传所审文件的相同摘要。取不到材料时返回不可用，未知答案返回空事实集。工具在宿主内运行，需自行实施读权限、文件真实路径、大小限制与取消。模型不能注册工具或提供可信检查结果。
- 每条主张记录来源任务、作者、议题、材料引用、关联假设、支持或反驳、前一版本及关联消息。程序只核对指定答案字段。模型理由、建议修复值和引用的外部陈述不会随答案一起升级为事实。针对实际文件的发现含严重程度、位置、复现、证据、影响、建议与阻塞性。保留 blocker、issue、suggestion、risk。阻塞发现与程序通过结论冲突时暂缓验收。修订后的审计创建新实例，重读完整目标、标准和文件，上次结果保留为历史。相同路径的旧摘要、派生证据和判断失效。
- `catalog` 由可信宿主指定 `kind/client/paths/instruction`。参与者只提名 collect、experiment、inspect、verify、implement 或 repair，无法改写指令、路径或会话。前四类走只读派发。审计期间保持所查文件不变，修复经组织生成计划。实作和修复仍受原生权限、额度、槽位和审批限制。无授权的请求不会投递。确切回执进入 Task Store 后才释放检查节点，报告始终作为不可信数据。工具和原生执行的信任边界沿用 Phase 2。

## 终止、恢复与验收

同一运行的所有任务通过 SQLite 事务认领、预留、结算和确认收件。全局限制实例、层级、任务、消息、调用、并发、Token 等效成本、输出及墙钟。另限 `maxParticipants/maxRounds/maxTopics/maxRequests`。无待答事件、重复消息或不再出现新证据时提前进入检查。等待原生结果时只有原运行时监督。已提交任务的监控和中止沿用精确回合控制。私有状态和原始提示不进入默认 Trace，显式证据导出仍须按项目数据处理。

使用 `drive/control/exportTrace`，从同一 SQLite 与原生任务账本恢复。暂停保留待办，在途结果不明时避免自动重发。审批槽、MAS 子任务和原生任务分别绑定，排队、未知和部分报告不当作完成。混合宿主支持在剩余授权内纠正一次已拒绝的修复计划，以及用全新独立审计替换一次纯回复格式失败。后者禁用额外执行和邀请，已有阻塞发现、外部请求或不明结果时不自动恢复。运行期限不延长。

`discussions[].outcome` 区分 completed、conditional、major-disagreement、insufficient-evidence、defect、budget-exhausted、external-unavailable、cancelled、execution-failed。项目层另保留原有状态与失败原因。只有确定性验证且所需审计完整才产生最终 `resultRef`。对未通过的提案，宿主仍可读取候选方案、查证建议、风险、反例、争议及行动请求。审计阻塞仅触发原授权内有限返工，不因回复数量或预算耗尽而通过。

## 真实验收与负例

本轮使用用户已有的 `deepseek-chat` 配置，供应商返回 `deepseek-flash`，档案无额外推理档位。原生任务使用指定测试会话的 `gpt-6-luna` / `medium`。输入均为合成材料。下表中的调用和 Token 只计算认知模型。

| 任务 | 调用 | Token | 总耗时 | 观察 |
| --- | ---: | ---: | ---: | --- |
| [A · 站点选择](mas-phase-3-debate.trace.json) | 11 | 12,748 | 8.465 秒 | 按仪器记录生成三名独立分析者。初始 B、A、C，三次定向投递均消费，含两次质疑及一次反例。记录三次选项改变，含一次 B→A 和复算后两次 A→C。综合者选择 C。 |
| [B · 错误证明](mas-phase-3-consensus.trace.json) | 6 | 5,124 | 2.957 秒 | 受控注入一份错误的唯一性证明，明确要求按现有证明给暂定判断。三人均暂选 unique。独立检查用原始键 trim 后转小写，Oak 与 OAK 加尾空格发生重复。三人复核后都改为 duplicate。 |
| [C 首试 · 可用性](mas-phase-3-availability.trace.json) | 3 | 4,136 | 140.142 秒 | 首稿预置重复计算重叠时间。Codex 在一个原生回合内自行修好。程序逐分钟扫描得到 API、缓存、Web 的停机时间 70、10、0，文件正确。但一位审计者误算为 65，另一份回复被拒，项目保持失败。未证明组织发起返工。 |
| [C · 错误预算闭环](mas-phase-3-hybrid.trace.json) | 9 | 15,094 | 188.849 秒 | 使用上一步实际文件为输入，单独批准此项目，首稿限定交付即停。两次真实原生派发及回执，跨版本独立审计，确定性全量复验通过。 |

A 各站独立求和为 A = 6 + 1 + 2 = 9，B = 1 + 7 + 2 = 10，C = 4 + 3 + 1 = 8。去年的推荐只作干扰。初轮没有看到完整数据。最终纠错中检查器提供了重要新信息，不能把结果归因于讨论本身。B 的错误来自人工构造的假证明，不能据此估计自然从众率。两项早期试跑分别消耗 12,755 和 4,087 Token，暴露自由文本判断误计修订和检查引用不明确的问题。现以闭集选项和显式可引用检查结果规避。含早期失败的全部六次实验共 45 次认知请求、53,944 Token。

C 在用户指定的 `character-os-acceptance-test` 工作区内新增合成 `mas-phase-3-incidents.json`、可用性报告 `mas-phase-3-availability.json` 和错误预算表 `mas-phase-3-error-budget.json`。两次独立项目批准各只允许写入一份交付物。原有工作区文件与基线一致。最后一次批准 `37930d72-df2a-4e07-a7a4-317469ff71b2` 的原生记录如下。

1. `goal:1` 对应回合 `01a2744a-a4eb-7d32-aba6-89a8a2de01e4`。Codex 交付明确注入的负余额截断错误。首版摘要为 `ed72f032a790d203db28b4ba06e7fd3450c1e88922a3fa157ed41d89ca1cd158`。
2. 两位独立审计者从真实文件发现 API 余额为 0，分别建议 −60 和 −40。共识仅限于拒绝首稿。一名审计者的算术确实错误。程序按 1000 分钟、99% 目标核定额度 10，余额应为 10 − 70 = −60。审计提交返工请求，组织首次规划回复未通过校验，未投递。沿原授权恢复一次规划并绑定新节点。
3. `goal:2` 对应回合 `01a2744b-9a26-76a3-a430-be9f9ce6beff`。Codex 修复后的 SHA-256 为 `73e082aa18557c97c7869f97dc236b4c37ff35e20639e5d0f0cc2199804d48f1`。首组修后复验回复均被结构校验拒绝，程序通过仍未放行。补强输出合约后显式续接，另两位独立审计者重新检查实际文件。余额分别为 −60、0、10，只有 API 超出预算。程序核对全部服务、字段、类型、边界与文件摘要。原生任务未重放，两个槽位均有独立 `codex-queue` 可信终态。
4. 两次原生计数器分别为 362,619 与 488,810 Token，合计含 846,208 缓存输入 Token。另一次可用性首试用了 946,745 原生 Token，其中 823,040 缓存输入。原生计数来自既有长会话，不能与认知 Token 相加推断费用。Antigravity 在线，预检列表无该项目的精确可委派会话，未派发。

Trace 保存真实开发运行的原始事件。后续新增的 `verificationScope`、`evaluation`、显式失效事件与自动恢复分支可能未出现在旧记录中。实跑的两次恢复均由本机验收脚本在开发中显式续接，最终脚本已接入有界恢复。独立审计的证据和失败状态均保留。没有对线上手机链路、桌面启动自动接管、跨项目调度或工程领域的通用正确率作出验证。

## 本机复现与 Phase 4

使用 Node 24 及原模型配置。凭据沿用 Phase 1 环境变量，勿写入仓库。

```sh
profile="$HOME/Library/Application Support/Character OS/chat/model.json"
scratch=$(mktemp -d)
node scripts/mas-experiment.js start debate "$scratch/runs.sqlite" "$profile" > "$scratch/a.json"
node scripts/mas-experiment.js start consensus "$scratch/runs.sqlite" "$profile" > "$scratch/b.json"
node scripts/mas-experiment.js start compare-independent-ensemble "$scratch/runs.sqlite" "$profile"
```

原生复现使用干净的独立测试项目与已核实的同项目空闲会话。取 C 首试 Trace 的首个 `discussions[0].evidence` 中的 source 内容作为故障记录，或取 C 闭环 Trace 中的 source 内容作为可用性输入。文件名取该项的 `source`，正文取 `text`。每个试验建立独立临时目录，目标输出必须尚不存在。只有核对确认卡、取得批准后才执行最后一步。处理中断后用同目录的 `resume` 核对，禁止新建批准重放未知派发。

```sh
export CHARACTER_MAS_FIXTURE_PROJECT="$test_project"
export CHARACTER_MAS_TRIAL=error-budget
native=$(mktemp -d)
node scripts/mas-native-experiment.js start "$native" "$profile"
node scripts/mas-native-experiment.js prepare "$native" "$profile" "$session_key"
node scripts/mas-native-experiment.js approve "$native" "$profile" "$plan_id" > "$native/trace.json"
```

[实验配置](../../src/mas/society-experiments.js) 提供 `compare-single-agent`、`compare-independent-ensemble`、`compare-centralized`、`compare-decentralized-debate`、`compare-hybrid`。共享 `shared-sites-v1`、原始观测、计算公式、模型配置和资源上限。A 的私有分片试验另用 caseId。中央与混合模式由组织动态规划工作，混合模式额外比较工作结果。用检查器给出的最终答案衡量系统交付，同时分开报告初判、检查前预测、检查后变化、错误放大、少数证据保留、未决比例、成本及延迟。五模式执行路径已在受控测试验证，尚未进行同题多次真实采样。

Phase 4 可在 `createOrganization` 与 `createDeliberation` 之前接入选型策略，按约束和风险指定参与者、协议、工具目录、验证器和预算。继续使用原项目作用域、任务账本和 `exportTrace(id, {evidence:true})`，优先补齐按项目统一额度、跨模式切换、未确认发现的专项验证与同预算重复实验。内部命令只用于验收，手机端长期目标不要求用户配置这些参数。
