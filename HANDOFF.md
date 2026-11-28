# Character OS · Companion Chat & Agent Orchestrator v1

分支 `feature/agent-orchestrator-v1`，最新功能提交 `98096e59`（Phase B）与 `9ea02fd7`（Phase A）。本文另有交接提交。

## 最近关键提交

- `98096e59`（Phase B）：重构 Agent 委托为显式六阶段事务流（Prepare → Confirm → Execute → Verify → Restore → Observe）：
  - Prepare 100% 后台执行：`antigravityAdapter.listModels` 改为纯后台 AX + 真实观测缓存（`antigravity-model-cache.json`），绝不在确认前激活 Antigravity 或打开下拉菜单；`send_agent_message` 支持 `create_new_session: true` + `project`，把新会话草稿创建、模型切换、核验与提交合并进确认后的单次前台事务（禁止在确认前调用 `create_agent_session`）。
  - Confirm 卡片补齐完整披露：显示新建/已有会话、模型与档位、实时核验状态标签、后台直投 vs 短暂 1 次切前台并自动恢复的明确提示，并在准备阶段拦截不可用/未广告的模型（`model_unavailable`）。
  - Execute 串行队列隔离：`agent-registry.js` 实现按客户端 FIFO 队列与全局前台 GUI 事务互斥锁（纯后台 `codex queue` 与前台 GUI 事务互不阻塞），同时严格检测不可用/灰显模型选项并逐阶段回调（`preparing` / `confirming` / `locating` / `switching_model` / `delivered` / `unconfirmed` / `started` / `awaiting_approval` / `completed` / `failed`）。
- `9ea02fd7`（Phase A）：
  - Workspace（`src/dashboard.js`）与 Settings（`src/settings-window.js`）恢复为普通 macOS 应用窗口（`level=0`、非置顶、不强制覆盖全屏 Space、支持正常移动/缩放/最小化/退居后台，关闭仅隐藏不退出桌宠）。
  - 聊天浮窗重构为「桌宠伴随式三态面板」（`collapsed` / `compact` / `expanded`）：独立纯色 Graphite 表面（`transparent: false`、无 `vibrancy`、无 `-webkit-app-region: drag`）、`NSFloatingWindowLevel` 跨普通/全屏 Space 悬浮且不遮挡中文输入法、失焦不自动隐藏且立刻释放键盘焦点、严格锚定在桌宠 `union(spriteRect, hitWin)` 与 Halo 之外并跟随桌宠移动，同时在 `topmost-runtime.js` 注册避让防止 SkyLight `hitWin`（level 1500）抢占点击。
- 前序稳定性提交：`246d2e27`（Gemini Chrome 扩展零标签探测与窗口路由）、`913f56a5`（去除 drag region 与交互诊断）、`6767d1fb`（`codex queue` 后台匹配与焦点自动恢复）、`a656060d`（协作取消 worker 与历史线程/模型解析）。

## 实机与自动化验收

| 范围 | 结果 |
| --- | --- |
| 伴随式聊天面板实机 OS 级点击（Electron + `CGEvent`） | 连续 2 轮「失焦切到 Antigravity → 首次点击回面板 → 展开 → 打开模型菜单 → 聚焦输入框 → 收窄 → 收起到桌宠」：9/9 次 OS 级鼠标点击精准命中目标控件，失焦后保持可见且释放焦点，`dragRegions === 0` |
| Workspace 普通窗口实机验证 | 实机 Electron 检查 `level === 0`、`alwaysOnTop === false`、`minimizable/resizable/movable === true`、`hidesOnDeactivate === false` |
| Phase B 实机 Prepare 零切前台验证 | 对真实运行的 Codex（6 项目 / 9 会话 / 10 模型）与独立 Antigravity（5 项目 / 8 会话 / 后台读取 `Gemini 4 Neon / xhigh`）完整执行 discover、listModels、新建会话准备、已有会话准备、不存在模型拒绝：`switchedForeground === false`（0 次切前台）；无效 Codex 模型确认前即返回 `model_unavailable`；已有 Codex 线程无改模返回 `willSwitchForeground: false`（`Codex background queue`） |
| 定向单元测试 | 46 项测试全通过（`agent-model-selection`、`agent-integration-v2`、`orchestrator-tasks`、`personal-agent-*`、`phase-a-window-quota`、`chat-model-profiles`、`quota-*`） |
| 4 组主动切模真实端到端发消息 | 按约束未擅自向用户测试会话或当前开发会话（`Character OS UI/UX Redesign`）注入测试消息，等待用户确认目标会话后即可执行实机 4 场景发送验收 |

## 已知边界与平台限制

- **Codex 后台与前台边界**：已有线程不切换模型或已保存模型+档位完全一致时，走 `codex queue` 真后台（0 次切前台）；新建会话或主动切换模型/档位因桌面客户端无对应后台协议，仍需在用户确认后短暂切换 1 次前台并在提交后自动切回原应用。
- **Antigravity 后台与前台边界**：查询状态与 Prepare 阶段 100% 纯后台（0 次切前台）；Antigravity 暂无官方后台派发/切模协议，确认后的执行阶段（新建草稿/切换模型/核验/发送）合并为单次短暂前台事务，并在提交后立刻恢复原应用与剪贴板。
- **macOS 跨 Space 恢复限制**：若原前台应用位于另一全屏 Space，恢复前台焦点会触发系统 Space 切换动画；若执行期间用户主动切换到了其他应用，系统会自动跳过恢复，绝不抢回焦点。
- **Gemini Chrome 扩展**：更新 `extensions/gemini-quota/` 后需在 `chrome://extensions` 手动点一次刷新（Reload）生效；可在 Workspace 切换为「仅复用已开标签页」或「暂停后台同步」。
