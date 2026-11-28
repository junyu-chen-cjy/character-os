# Character OS · Agent Orchestrator v1

分支 `feature/agent-orchestrator-v1`，最新功能提交 `246d2e27`。本文另有交接提交。

## 最近关键提交

- `a656060d`：消除 `koffi` worker `worker.terminate()` 导致的 Electron 崩溃（改为 `SharedArrayBuffer` 协作取消）；修复 Codex 历史线程恢复（`thread/read` + 窗口/WebArea 标题回退 + 重复标题正文片段核验 + 动态模型目录识别）与 Antigravity 非前台模型检查、子菜单档位读取及 `. Applies to ...` 后缀解析。
- `6767d1fb`：实现 Codex 已有线程模型/档位已匹配时直接走 `codex queue` 纯后台投递（`deliveryMode: "background"`）；压缩必需前台操作耗时，并在投递后自动恢复用户原前台应用（仅当目标 Agent 仍在前台、用户未切走时恢复，`deliveryMode: "brief_foreground_restored"`）。
- `913f56a5`：彻底移除指令浮窗 `-webkit-app-region: drag` 改用 JS 指针拖拽；修复 macOS `setBounds` 缩放顶边偏移与 `<select>`/IME 失焦误隐藏；加入 AppKit Key Window 强制激活与 `CLAWD_CHAT_DEBUG=1` 诊断日志。
- `246d2e27`：优化 Gemini Chrome 扩展读取策略（先零标签页 authenticated `fetch` 探测登录/SSR → 复用并静默刷新已有 `/usage` 标签页 → 优先最小化/非前台窗口打开临时标签 + 指数退避），并在 Workspace → Quotas 新增后台同步模式与频率切换。
- 既有基线提交：`be00fb68`、`d27b652e`、`e30b5808`、`9aca5d16`。

## 实机与自动化验收

| 范围 | 结果 |
| --- | --- |
| 模型解析与目录读取（实机只读） | Codex 后台读取 `currentModel: GPT-6 Luna / low` 及 `model/list`（10 个动态模型）；Antigravity 正确剥离 `. Applies to /btw and messages sent after this turn` 后缀，读取 `Gemini 4 Neon / xhigh` |
| 指令浮窗鼠标与焦点（实机 Electron + OS `CGEvent`） | 连续 hide/open/动态高度变化（60→136、83→136）验证：`dragRegions === 0`、顶边 `y=236` 零漂移、真实 OS 点击命中 `#model-picker-button` 与 `#message` 并稳定恢复输入焦点与 Key Window 状态 |
| 定向单元测试 | 45 项测试全通过（`agent-model-selection`、`agent-integration-v2`、`orchestrator-tasks`、`personal-agent-*`、`phase-a-window-quota`、`chat-model-profiles`、`quota-*`） |
| 4 组主动切模端到端发消息 | 待用户确认测试目标后再向真实 Codex/Antigravity 测试对话发送无害消息验收（本轮未擅自注入任何用户对话或当前开发对话） |

## 已知边界

- Codex 已有线程不改模或目标模型/档位已一致时可走 `codex queue` 纯后台；新建会话或主动切换模型/档位受桌面客户端协议限制需短暂切前台并自动恢复原应用焦点。
- Antigravity 暂无官方后台派发协议，主动切模/发消息走短暂切前台 + 自动恢复原应用焦点。
- `https://gemini.google.com/usage` 返回 `X-Frame-Options: DENY` 且为前端 SPA 渲染，无已开 `/usage` 标签且仅有一个活动 Chrome 窗口时仍需短暂使用非活动标签页；可在 Workspace 切换为「仅复用已开标签页」或「暂停后台同步」实现完全零弹窗。
- 注意：`extensions/gemini-quota/` 更新后，需在 Chrome `chrome://extensions` 中点一次刷新（Reload）让新后台脚本生效。
