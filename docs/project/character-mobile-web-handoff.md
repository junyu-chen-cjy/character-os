# Character Mobile Web App · 接入基线

## 公网传输

生产 Relay 使用 `https://relay.junyuchen.ai`，WebSocket 为 `wss://relay.junyuchen.ai/v1/connect`。Mac 上的 Character OS 是设备、记忆和任务状态的权威来源。手机使用同一个 [Network SDK](../../src/network/character/client.js)，通过 Relay 和配对设备建立端到端加密会话。接口及事件遵循 [Network v1](character-network-v1.md) 和 [Core API v1](core-api-v1.md)。

已在开发环境用 esbuild 按 Safari 17 和 Chrome 120 目标打包 CommonJS SDK，产物约 27 KB，未引入 Node 模块。Node CLI 负责终端、文件和本地凭据读写。浏览器版本需要 HTTPS 安全上下文以及原生 Web Crypto、WebSocket、fetch 和 AbortSignal，iOS Safari 与 Android Chrome 仍需实机验收。

独立前端可使用预留域名 `character.junyuchen.ai`。当前公网 Relay 对该 Origin 返回 403。启用跨源方案时，需在 Relay 明确允许这个 HTTPS Origin，处理 `/v1/token` 的 JSON POST 和 `/v1/devices` 的 Bearer GET 预检，为错误响应提供对应 CORS 响应头，并在 `/v1/connect` 校验相同的 WebSocket Origin。每条允许规则按确切 origin 配置，跨源访问继续要求配对、短期令牌和设备证明。前端静态资源由独立可信部署交付，连接策略 `connect-src` 可限于 Relay HTTPS/WSS。服务器运维凭据、模型 Key 和设备私密身份留在各自的信任边界内。

## 客户端流程

| 屏幕或动作 | SDK 与 Core API |
| --- | --- |
| 配对与设备 | Mac Settings 生成五分钟一次性码。手机调用 `pairDevice` 展示指纹。用户在 Mac 核对并批准范围，再用 `devices()` 查在线。按设备保存配对记录。 |
| 聊天 | `GET /chats`、`GET /chats/{chatId}/messages`、`POST /chats/{chatId}/messages`。`chat.stream` 是替换式暂态文本，完成后以聊天历史为准。 |
| Workspace | `GET /projects`、`GET /projects/{projectId}`、`GET /tasks`，按项目读取 `/report` 和 `/artifacts`。报告需要 `reports` 范围。 |
| 项目授权 | `POST /projects`、`GET /chats/{chatId}/plan`、`POST /chats/{chatId}/plans/{planId}/decision`。展示批准范围和版本。执行仍依赖 Mac 生成的确认卡与 Agent 权限。 |
| 断线恢复 | 保存上一条处理完的事件 ID。通过 `events({cursor})` 恢复，收到 `reset` 时重拉聊天、项目和任务快照。写入在模糊失败后先核对历史，再使用原幂等键重试。 |

访问令牌在内存短期使用。客户端刷新凭据和加密密钥使用设备侧私有存储，配对码只在输入当次使用。丢失本机凭据或设备撤销后，需要重新配对。配对和网络错误界面应区分设备离线、会话断开、权限不足和凭据撤销。

开发首轮以真实手机为准，按配对及撤销、两轮聊天、应用进入后台后游标恢复、项目预览与批准四条链路验收。首次项目测试沿用只读任务和最小客户端授权。
