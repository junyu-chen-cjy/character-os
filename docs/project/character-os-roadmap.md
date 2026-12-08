# Character OS 产品路线

Character OS 是 **Agent of Agents**，即管理下属智能体的跨 AI 生态个人智能体。目标是在日常使用与自主性上达到类似 ChatGPT Dot 的水平，并保留跨生态协调、模型自由选择、额度管理、长期记忆和桌宠陪伴。用户可以直接协调 Codex、Antigravity 及未来具备相关能力的其他 Agent。

Character OS 负责自然语言交互、人格、目标理解、长期记忆、任务分解、Agent 与资源选择、上下文传递、授权、持续监督、成果评估、返工、接续、主动反馈与经验学习。复杂 Computer Use、联网研究、文件处理和工程开发交给具备对应能力的成熟下属 Agent。Chat Studio、Workspace、Telemetry、额度监控、桌宠及设置继续保留。

| 顺序 | 阶段 |
| --- | --- |
| 1–3 | Foundation、Telemetry、Memory v1 已实现 |
| 4 | Chat Studio 已实现，待用户体验验收 |
| 5 | Computer Use 基础操作稳定化，待用户验收 |
| 6.1–6.4 | 保留 Agent Orchestrator v2、Character Runtime v1、Decision Engine v1 和 Experience Learning v1 |
| 6.5 | Agent Coordination Stabilization，稳定化任务身份、批准、投递、监督和回执 |
| 6.6 | Agent Collaboration，同会话连续委托、有限跨 Agent 接续、原生回合干预和交付物核验 |
| 6.7 | Autonomous Orchestration，目标级授权、有限后台委托、证据评估、复核和返工 |
| 6.8 | Goal & Proactive Management，长期目标和基于 Agent 的主动工作 |
| 验收 | 综合真实工作流验收，确认 Agent 协调能力成熟 |
| 7 | Character Core API |
| 8 | Identity & Account |
| 9 | Web & Mobile |
| 10 | Windows Native |
| 11 | Character Network |

原创角色、Live2D 与 Universe 联动独立发展。统一账号和跨设备建设安排在 Agent 协调综合验收之后。

## Computer Use 的产品范围

Computer Use 是辅助执行能力。Chat Studio 与伴随聊天共享基础工具，可查询运行中和前台的应用、显示器、窗口及必要系统状态，读取目标窗口的 Accessibility 控件和请求的显示值，按需获取受授权的单窗口截图。基础动作包括打开应用、切换或恢复窗口、打开文件和目录、搜索文件、点击已确认的控件、在校验后的编辑器输入指定文字及执行受控快捷键与滚动。

macOS 保留固定版本 Cua Driver SDK、窗口与元素的身份验证、原生 Accessibility 接口。单个回合绑定最新请求、目标应用及窗口，按范围授权并可停止。权限有限的 System Settings 常规页面和非敏感状态走原生校验。密码、认证、安全与隐私配置以及私人会话内容留在手动流程。文本模型通过 AX 工作，截图仅用于已配置图像输入且取得相应授权的目标窗口。

本机基础工具维持已交付的范围。自研通用 Computer Use、独立浏览器 Agent、Coding Agent 和深度研究执行器退出研发路线。复杂任务通过成熟下属 Agent 执行，Character OS 提供能力发现、范围授权、监督和接续。已获批、实际投递、接手、收到回复和明确完成分别报告。

## Character Intelligence 的经验闭环

Experience Learning 使用现有任务账本的精确原生回合、结构化授权和用户确认反馈，生成默认仅本地的 Memory 经验卡。原生完成、用户认可、失败环境和可测量的成本是独立字段。仅收到回复、未知或取消的任务不会作为成功样本。达到证据门槛的同类经验、以及用户明确确认的范围策略，可以影响可用候选的排序。明确选择和授权范围优先。用户可编辑、固定、禁用或删除经验。默认统计和排序通过本地规则执行。

## Agent 协作

用户可以在同一聊天继续向已定位的 Codex 或 Antigravity 会话提问、委托检查、复核或返工。也可以一次批准最多四项串行委托。各步绑定批准范围与前一原生回合。需要明确完成的接续会等待可信终态，收到 Antigravity 回复后仍可保留成果并等待用户决定。Codex 的运行中干预受共享原生服务和实际回合状态约束。项目交付物核验与原生报告分开记录。

明确的自主目标使用一张有项目、文件、模型、共享范围和预算的确认卡。已批准的目标在应用运行期间按真实回合和项目证据推进，按需安排复核和有限返工。只读交付可以独立核验，潜在冲突写入需要可靠的原生终态。普通聊天保持原有路径，长期目标与主动发现留在后续阶段。
