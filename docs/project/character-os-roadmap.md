# Character OS 产品路线

Character OS 是具备独立人格、长期记忆、感知、决策和执行能力的跨 AI 生态个人智能体，也是协调不同 Agent 的本机入口。用户可在 Character OS 里直接指挥 Codex、Antigravity，以及未来的 Claude Code 和其他 Agent。

长期研发重点是理解用户目标、独立人格、长期记忆、自主规划与监督、模型和订阅资源调度，以及跨 AI 生态的 Agent 协调。常驻能力涵盖主动交互、持续工作和自动接续。

| 顺序 | 阶段 |
| --- | --- |
| 1–3 | Foundation、Telemetry、Memory v1 已实现 |
| 4 | Chat Studio 已实现，待用户体验验收 |
| 5 | Computer Use 基础操作稳定化，待用户验收 |
| 6 | Character Intelligence v1 已实现 Agent Orchestrator v2、Character Runtime v1、Decision Engine v1 和 Experience Learning v1 |
| 7 | Character Core API |
| 8 | Web 与移动端 |
| 9 | Windows 原生支持 |
| 10 | Character Network |

原创角色、Live2D 与 Universe 联动并行发展。

## Computer Use 的产品范围

Computer Use 是辅助执行能力。Chat Studio 与伴随聊天共享基础工具，可查询运行中和前台的应用、显示器、窗口及必要系统状态，读取目标窗口的 Accessibility 控件和请求的显示值，按需获取受授权的单窗口截图。基础动作包括打开应用、切换或恢复窗口、打开文件和目录、搜索文件、点击已确认的控件、在校验后的编辑器输入指定文字及执行受控快捷键与滚动。

macOS 保留固定版本 Cua Driver SDK、窗口与元素的身份验证、原生 Accessibility 接口。单个回合绑定最新请求、目标应用及窗口，按范围授权并可停止。权限有限的 System Settings 常规页面和非敏感状态走原生校验。密码、认证、安全与隐私配置以及私人会话内容留在手动流程。文本模型通过 AX 工作，截图仅用于已配置图像输入且取得相应授权的目标窗口。

复杂 GUI 工作流和自主视觉循环暂停。用户明确要求委托时，通过现有 Codex 或 Antigravity 原生入口交接，并依据实际连接的 Agent 能力选择。已获批投递、Agent 接手和最终完成分别报告。统一能力发现、监督和授权接续由 Agent Orchestrator 和 Runtime 提供。

## Character Intelligence 的经验闭环

Experience Learning 使用现有任务账本的精确原生回合、结构化授权和用户确认反馈，生成默认仅本地的 Memory 经验卡。原生完成、用户认可、失败环境和可测量的成本是独立字段。仅收到回复、未知或取消的任务不会作为成功样本。达到证据门槛的同类经验、以及用户明确确认的范围策略，可以影响可用候选的排序。明确选择和授权范围优先。用户可编辑、固定、禁用或删除经验。默认统计和排序通过本地规则执行。
