# Character Core API v1

## 本机接入

Character OS 主进程通过现有 HTTP 监听器提供 `http://127.0.0.1:23333/api/v1`。端口冲突时沿用现有监听器的回退端口。客户端可以通过 `--port` 指定实际端口。桌宠、Studio、Workspace、Settings 和旧的 hook 路由继续使用原有入口。

在本机终端为当前应用的用户数据目录创建一个客户端凭据。选择所需权限。使用自定义用户数据目录时给客户端传入同一个 `--user-data`。

```sh
node scripts/core-api-client.js init --scopes read,chat,prepare,approve,control,reports
node scripts/core-api-client.js get /
node scripts/core-api-client.js get '/chats?limit=10'
node scripts/core-api-client.js post /chats '{"title":"API chat","memoryDisabled":true}'
node scripts/core-api-client.js get /openapi.json
node scripts/core-api-client.js watch
```

`init` 在 `<userData>/core-api-v1/client.json` 创建随机凭据。POSIX 系统要求文件归属当前账号且权限为 `0600`。Windows 应使用当前账号私有的应用用户数据目录。客户端直接加载文件，终端只输出客户端 ID、已授权范围和凭据文件位置。独立实现从同一私有配置读取凭据并发送 `Authorization: Bearer <token>`。执行 `revoke` 删除凭据。新请求立即失效，现有事件流在下一次 15 秒心跳时关闭。换用不同范围时撤销后再创建。持有该凭据的本机进程拥有选定范围的所有权限。

## 服务和接口合同

JSON 请求使用 UTF‑8 和 `Content-Type: application/json`。响应为 `{"data":…,"cursor":"<epoch>:<sequence>"}`。错误为 `{"error":{"code":"…","message":"…","requestId":"…"}}`。`GET /openapi.json` 返回由路由请求 Schema 生成的 OpenAPI 3.1 合同，也可使用客户端的 `contract` 命令离线读取。

| 范围 | 接口 |
| --- | --- |
| `read` | `GET /`、`/events`、`/openapi.json`、`/chats`、`/chats/{chatId}`、`/chats/{chatId}/messages`、`/models`、`/character` |
| `chat` | `POST /chats`、`/chats/{chatId}/messages`、`/chats/{chatId}/stop`、最新普通对话轮的编辑与重新生成，以及 `PATCH /chats/{chatId}/model` |
| `prepare` | `POST /projects`、`/agents/delegations`、`/tasks/{taskId}/control` |
| `prepare` 或 `approve` | `GET /chats/{chatId}/plan`、`/chats/{chatId}/plans/{planId}/decision` |
| `approve` | `POST /chats/{chatId}/plans/{planId}/decision` |
| `read` | `GET /projects`、`/projects/{projectId}`、`/projects/{projectId}/artifacts`、`/tasks`、`/tasks/{taskId}`、`/tasks/{taskId}/artifacts`、`/tasks/{taskId}/usage` |
| `control` | `POST /projects/{projectId}/control`、`/tasks/{taskId}/stop-supervision` |
| `reports` | `GET /projects/{projectId}/report`、`/tasks/{taskId}/report`。此范围也解锁聊天历史中的本地工作报告。 |
| `artifacts` | `GET /projects/{projectId}/artifact?name=…`，读取已完成项目明确核验的交付文件 |
| `preferences` | `PATCH /models/default`，选择共享的全局默认模型 |
| `read` | `GET /agents`、`/agents/sessions`、`/agents/activity`、`/agents/{client}/models` |
| `read` | `GET /quota`、`/quota/intelligence`、`/telemetry/usage`、`/telemetry/generation` |
| `memory` | `GET /memory`、`GET /memory/{memoryId}`、`POST /memory`、`PATCH /memory/{memoryId}`、`DELETE /memory/{memoryId}` |

所有路由均相对于 `/api/v1`。常见状态码为 `401` 凭据无效，`403` 范围或连接受限，`404` 对象或版本不存在，`409` 会话忙、确认卡过期或重复使用，`422` 业务预检拒绝，`429` 本地资源上限。已批准的后台执行可能在返回 `202` 后受原生权限、模型、工作区或额度阻塞。查看聊天回执和项目状态以获取实际结果。

### 聊天、项目和 Agent

- `POST /chats` 创建真正持久的聊天。Studio 与 API 读取同一会话。消息提交返回 `chatId` 和 `userMessageId`。同一聊天的下一轮可以使用已保存的上下文。停止请求带回准确的 `userMessageId`。现有 ChatService 每次只运行一轮生成或确认动作。
- `PATCH /chats/{chatId}/model` 以 `profileId` 和可选 `effort` 绑定所选聊天。项目详情中的 `scope.planner` 和 `scope.targets` 记录批准时绑定的中心配置及原生模型。Model Profiles 仅返回可选参数、模型名及凭据可用性标记。
- `PATCH /chats/{chatId}/messages/{messageId}` 编辑最新普通用户消息，`POST /chats/{chatId}/messages/{messageId}/regenerate` 替换对应的普通回复。两者重新生成文本，保持既有项目和授权记录。
- 项目目标和原生委托先生成持久确认卡。提交项目时指定准确的登记目录、客户端、原生会话键、成功条件和最多八个核验路径。项目控制命令为 `pause`、`resume`、`cancel` 或 `revoke`。恢复继续沿用原授权和截止时间。委托的 `interrupt` 或 `supplement` 请求单独准备确认卡，只在共享 Codex 连接能核实精确活动回合时可用。停止监督会停止观察或未发出的接续工作，原生任务可能继续运行。
- 通过 `GET /chats/{chatId}/plan` 阅读服务器生成的范围，向该计划的 `/decision` 提交 `{"version":"<计划版本>","approved":true}` 或 `false`。批准体只含版本和决定。Studio 可以显示并决定 API 准备的同一张卡。Studio 准备的卡继续由本机界面处理。API 卡限定可核实的后台通道。原生硬性权限和批准仍由原客户端执行。已批准项目的 ID 形如 `goal:<planId>`，创建验证完成后可查询。查询决定接口可恢复批准账本结果。
- 项目 `waiting` 或 `running` 期间可有额度等待、队列确认、原生接手等状态。项目 `paused` 可在原授权内恢复。`completed` 有可核验交付，`blocked`、`cancelled`、`revoked` 已停止追加投递。项目终态和原生任务终态各自记录。`queued` 仅表示队列确认，`reply_observed` 或 `unconfirmed` 表示仍缺整轮证据。报告有单独分页接口。`/artifacts` 返回已登记文件和核验状态。`/artifact` 以清单名称选择一项，返回文件名、字节数和 Base64。文件必须在已完成项目的批准清单内，身份一致并且为普通文件，最大 2 MiB。更大或已变更的文件通过 Mac Workspace 处理。
- `GET /agents` 读取 Registry 的实际能力、可用性和额度。`/agents/sessions` 同时提供原生与 hook 视图，`kind` 标明来源。请求 `/agents/activity?client=codex&scope=last_finished` 可查看最近可证实的原生回合，不含转录文本。

### 分页和用量

- 列表使用 `limit` 和 `offset`，从响应取 `nextOffset`，为 `null` 时已读完。聊天消息从新到旧。刷新列表后按对象 ID 合并，偏移量会随新记录移动。报告偏移是 UTF‑16 文本索引。
- `/telemetry/usage?period=7d&view=groups&group_by=model,effort` 聚合既有历史。可用的范围选择包括 `start` 与 `end`、`period` 及 `quota_window`。起点含、终点不含。日期支持本地 `YYYY-MM-DD` 和带偏移量的 ISO 8601。用 `client`、`model`、`effort`、`session`、`project` 或 `pool` 限定范围。会话和项目维度沿用 Telemetry 的不透明统计标识。
- `/quota` 提供原生额度和读取时间，`/quota/intelligence?pool=codex&window=short&view=window` 给出容量估计、可信度及观测证据。保留 `unknown` 和 `null`。同一时间区间内的使用量与订阅窗口的容量是两个指标。

### 事件和重连

`GET /events` 使用 SSE 与 Bearer 请求头。应用内每个数据事件包含 `id`、`sequence`、UTC `time`、`type`、`object` 和 `data`。可见文本以 `chat.stream` 的完整暂态内容替换同一消息的显示，长内容通过聊天历史取得最终结果。其它事件包括 `chat.tools`、`chat.changed`、`approval.requested`、`approval.decided`、`agent.approval_required`、`task.changed`、`task.completed`、`project.changed`、`project.completed`、`agents.changed`、`telemetry.changed` 和 `quota.changed`。项目和任务事件携带阶段，用对象 ID 拉取详细快照、报告及交付物。

1. 初次订阅收到 `reset`，读取所需的聊天、任务、项目或额度快照。保留首条 `reset` 的游标，在应用快照后按事件身份合并新数据。
2. 断开后发送最后成功应用的 `Last-Event-ID`。同一应用进程且游标仍保留时，服务先发送未读事件再发送 `ready`。处理事件后再保存游标。
3. 重放最多保留 512 条及 2 MiB。应用重启、游标过旧或未知时收到 `reset`。此时重新读取持久快照，以聊天消息 ID、任务 ID 和已有回执身份去重。原生任务不依赖 SSE 连接，Studio 关闭时后台 Runtime 继续工作。

每次变更使用唯一的 `Idempotency-Key`。客户端生成的键为 16–96 个 URL 安全字符。相同凭据、路由、解析后的请求和键在 24 小时内只执行一次，重放带 `Idempotency-Replayed: true`。更改请求使用新键。正在进行的同一请求共享结果。若进程在已记录请求后崩溃，重试可能返回 `OUTCOME_UNKNOWN`。先通过聊天、决定或任务记录确认状态。批准账本继续按计划版本和原生投递槽防重，即使 HTTP 请求键已更换。

## 数据和安全

HTTP 只接受直接到 `127.0.0.1` 的本机连接，检查 Host 并拒绝浏览器 Origin 和转发头。现有 SSH 专用 ingress 只接受其既有路由。凭据文件缺失时，版本化路由要求身份校验。客户端遵循本机账号权限，同账号进程可能访问该账号的数据和凭据。报表和记忆需要单独范围。标记仅本机的 Studio 对话正文、桌面操作记录和临时聊天不会进入 Core API 历史。模型访问沿用已保存配置及系统钥匙串，API 响应省略凭据、模型系统提示和原生转录。文本层还应用现有令牌遮盖。记忆管理只访问已标记可共享的条目，API 聊天没有自动记忆提取。API 项目不打开应用窗口、不运行本机交付物功能检查，不提供通用 Shell、SQL、任意路径读写或原生授权决定端点。项目范围检查和 Agent 的原生沙箱共同约束投递，已经接收的原生任务由其自身权限系统控制。

## 后续 VPS 与设备连接

Character Network v1 已接入同一套路由、授权和事件系统，可通过本机 Relay 验证独立客户端接入。配对及远程传输合同见 [Character Network v1](character-network-v1.md)。

下一阶段可保留这里的业务接口和事件字段，在 Character OS 主动建立的加密连接上增加设备注册和访问代理。首次配对应在本机确认设备身份和范围，发放可撤销、短期的设备凭据。VPS 先只转发已授权请求与短期事件，模型密钥、记忆库、项目执行和原生权限保留在本机。上线前分别验证设备撤销、设备级幂等、服务端身份、授权过期、移动断线恢复和逐项目的数据传输同意。
