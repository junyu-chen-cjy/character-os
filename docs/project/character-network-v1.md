# Character Network v1

## 本机试用

```sh
CHARACTER_RELAY_LOCAL_TEST=1 CHARACTER_RELAY_PORT=8787 \
  CHARACTER_RELAY_DATA_DIR=/tmp/character-relay-test node relay/server.js
```

打开 Character OS 的「设置 → 通用 → Character Network」。填入 `http://127.0.0.1:8787`，启用远程访问并保存。在显示 Relay 已连接后生成一次性配对码。Relay 可在同一台 Mac 单独运行，也可在授权部署后通过 HTTPS 提供服务。Core API 继续由原回环监听器提供。

```sh
node scripts/character-network-client.js pair --relay http://127.0.0.1:8787 \
  --name "Network test client" --file /tmp/character-client.json
```

将配对码粘贴到命令的标准输入。独立客户端会输出校验指纹。在 Mac 核对相同指纹和客户端名称，选择范围并在原生弹窗批准。该文件包含配对凭据，POSIX 权限为 `0600`，应保存在客户端私有目录。

```sh
node scripts/character-network-client.js devices --file /tmp/character-client.json
node scripts/character-network-client.js get '/chats?limit=5' --file /tmp/character-client.json
node scripts/character-network-client.js get /quota --file /tmp/character-client.json
node scripts/character-network-client.js watch --file /tmp/character-client.json
```

发送和项目接口使用与本地 Core API 相同的请求体。发送聊天时并行订阅事件即可收到 `chat.stream`。项目先 `POST /projects`，按原聊天读取 `/chats/{chatId}/plan`，向具体计划的 `/decision` 提交相同版本的决定。查询 `/projects/{projectId}`、`/artifacts` 和 `/report` 获取后续阶段和证据。结果为 `queued` 时只表示原生队列已确认。调用时以 `--key` 固定同一业务请求的幂等键，连接中断后查询既有消息、决定和任务，再用原键重试。接口见 [Core API 合同](core-api-v1.md)。

## 连接与配对

- Mac 由主进程中的设备连接器主动打开 Relay WebSocket。设备凭据是安装级随机密钥，设备 ID 为该密钥的 SHA‑256 摘要。生产 Relay 的配置明确列出允许连接的设备 ID。连接后由设备上报有效客户端的 ID、刷新凭据摘要和期限。Relay 持久化这些路由字段。
- 配对码为 `cn1.<设备ID>.<邀请ID>.<随机密钥>`，有效期五分钟。通过可信本机界面交付给配对方。Relay 只收到公开的邀请 ID 和期限，首次认领后消费该邀请。客户端通过密文提交客户端 ID、名称、加密密钥和刷新凭据摘要。Mac 本机核对指纹并逐项授权后保存这一客户端。配对成功的密文绑定设备、邀请和客户端身份。
- 客户端刷新凭据有效期为 30 天。在 `POST /v1/token` 提交 `deviceId`、`clientId` 与 `refresh`，获得五分钟的内存访问令牌 `token` 和 `expiresAt`。使用 Bearer 访问 `GET /v1/devices`，每份凭据只返回已配对的设备及其在线状态。客户端可保存多份配对记录，选取其中一份建立连接。设置页可分别撤销客户端，设备立即关闭对应流并拒绝新请求，随后同步 Relay。设备访问通过关闭开关停止，生产 Relay 管理员可从 allowlist 删除设备 ID 并重启 Relay。
- Mac 和客户端断线后重新建立传输。Relay 使用 WebSocket Ping/Pong、握手超时、连接数、帧大小及速率限制。已经受理的模型或项目操作继续由 Core API 和 Runtime 跟踪。重新连接后使用上一条 SSE 事件 ID 恢复，超过事件缓冲范围时用 Core API 快照恢复。

## 协议与端到端保护

生产使用 `https://` 和 `wss://`，本机回环测试接受 `http://127.0.0.1`。配对和会话内容使用 Web Crypto 的 HKDF-SHA-256 派生方向独立的密钥，采用 RFC 7516 Compact JWE，固定 `alg=dir`、`enc=A256GCM`、96 位 IV 和 128 位认证标签。设备的加密握手绑定客户端随机值，客户端验证设备和客户端身份。双方随机值参与派生每次连接的方向密钥。请求绑定设备给出的会话随机值和唯一请求 ID，重复传输帧被拒绝。响应按分块序号校验顺序。HTTP Core API 的业务幂等键另行放在密文内，重连保留相同语义。 [JWE RFC 7516](https://www.rfc-editor.org/rfc/rfc7516.html) · [JWA RFC 7518](https://www.rfc-editor.org/rfc/rfc7518.html) · [HKDF RFC 5869](https://www.rfc-editor.org/rfc/rfc5869.html)

| 传输入口 | 用途 |
| --- | --- |
| `GET /healthz` | Relay 健康和协议版本 |
| `POST /v1/token` | 刷新凭据换取短期访问令牌 |
| `GET /v1/devices` | 返回此令牌绑定的设备和在线状态 |
| `WS /v1/connect` | 客户端先发 `client` 令牌与随机值或发 `pair` 邀请身份及密文。设备先发 `device` 凭据并同步有效客户端。双方经 Relay 收发 `frame`。 |

客户端 SDK 使用 `request(method, path, {body,key,signal})`、`devices()`、`events({cursor,signal,reconnect})` 和 `close()`。内部密文请求类型为 `request`、`events`、`cancel`，响应包括 `result`、`events`、`end`。大 JSON 或 SSE 输出按 UTF‑8 字节拆分，由 SDK 解码。单帧上限 384 KiB，请求体 128 KiB，单个 JSON 响应 4 MiB。使用分页减少历史查询负载。具体字段见 SDK 与共享协议模块。

Relay 信任边界包含设备和客户端的路由身份、建立时间、状态、包长、频率和 TLS 内的路由凭据。它看不到加密的 Core API 方法、路径、参数、消息、报告或记忆。获准范围和端到端密钥留在设备与客户端。应用层保护使用配对秘密和客户端长期密钥，不提供前向保密，钥匙泄露时应撤销并重新配对。Relay 可以断开或丢弃连接。远程批准仍需要设备生成并持久化的项目确认卡版本，Agent 原生审批继续生效。

## VPS 与移动接入

运行 `node scripts/package-character-relay.js` 可生成独立服务包。Phase 7.2 的回环验收中，Relay macOS 进程采样为 51.7 MiB RSS，SQLite 目录含 WAL 与 SHM 共 64 KiB。新加坡 VPS 的 systemd、TLS 入口、环境变量、日志和备份恢复见 [生产部署手册](../../relay/deploy/README.md)。实际部署状态和公网验收进度见 [HANDOFF](../../HANDOFF.md)。

下一阶段移动 Web App 可以打包 `src/network/character/client.js`，在受信任的 HTTPS 页面调用原生 WebSocket、fetch 和 Web Crypto。密钥和刷新凭据保存在端侧。使用设备范围管理界面展示授权，优先验证移动浏览器休眠恢复、设备撤销、SSE 游标持久化和项目卡的确认交互。独立前端 origin 所需的 CORS、WebSocket Origin 或同源入口方案见 [浏览器接入](../../relay/deploy/README.md#手机浏览器接入)。

公网地址、已验证的浏览器打包目标、跨源接入和首轮移动端验收路径见 [Mobile Web App 接入基线](character-mobile-web-handoff.md)。

## 真实项目验收

Mac 上的独立 Relay 客户端提交并批准对 `relay/package.json` 的只读核验。工作阶段的 Codex 原生回合返回 `character-relay`。经单独批准，另一条 Codex 原生会话复核同一文件，最终阶段返回 `review_pass`，客户端收到 `project.completed`、已核验文件及原聊天成功回执。两次实际投递分别属于工作和复核，文件的 SHA-256 一致。详情见 [HANDOFF](../../HANDOFF.md)。
