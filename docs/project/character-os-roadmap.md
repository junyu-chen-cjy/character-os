# Character OS 产品路线

Character OS 是具备独立人格、长期记忆、感知、决策和执行能力的跨 AI 生态个人智能体，也是协调不同 Agent 的本机入口。用户可在 Character OS 里直接指挥 Codex、Antigravity，以及未来的 Claude Code 和其他 Agent。

长期目标包括类似 ChatGPT Dots 的常驻能力，涵盖持续任务、主动交互、工作监督、自动接续和跨生态协作。

| 顺序 | 阶段 |
| --- | --- |
| 1–3 | Foundation、Telemetry、Memory v1 已实现 |
| 4 | Chat Studio 已实现，待用户体验验收 |
| 5 | Computer Use v2，优先解决 macOS 实机验收问题 |
| 6 | Character Intelligence、Agent Orchestrator v2、常驻 Runtime，待 Computer Use 验收 |
| 7 | Character Core API |
| 8 | Web 与移动端 |
| 9 | Windows 原生支持 |
| 10 | Character Network |

原创角色、Live2D 与 Universe 联动并行发展。

## Computer Use v1

优先级依次为 Agent 原生接口、操作系统结构化接口、Accessibility、屏幕与坐标。Codex 与 Antigravity 的会话定位、消息、模型和额度继续走专用工具。委托沿用 Prepare → Confirm → Execute → Verify → Restore → Observe。Computer Use 提供本机观察和操作接口，聊天服务负责当前回合的授权、时限、步骤上限和停止。平台接口可由未来 Windows 适配器实现。常驻 Runtime 和长期自主任务属于后续阶段。

## Computer Use v2

计算器、TextEdit 和 QQ 草稿任务由独立执行器处理。每个新任务只提交当前目标给规划模型，执行授权一次绑定目标应用和允许的动作，桌面回读在本机完成。执行器分别计量模型规划、动作、观察和处理时间，等待确认单独计时。只有实际回读满足成功条件时才展示已验证。

macOS 在现有签名进程内集成固定版本 Cua Driver SDK。计算器按键采用 SDK 后台窗口及元素令牌，TextEdit 用原生窗口身份验证新文稿，QQ 使用窄范围 Accessibility 读写以保护会话内容。其他应用保留现有细粒度路径。Codex 与 Antigravity 的原生适配仍优先。
