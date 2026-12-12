# Character OS Mobile Web App v1

生产前端 `https://character.junyuchen.ai` 使用 `https://relay.junyuchen.ai` 及 `wss://relay.junyuchen.ai/v1/connect`。四个页面复用同一台 Mac 的 Chat、Workspace、Memory 和模型设置。

## 构建与部署

```sh
npm ci
npm run build:mobile -- dist/character-mobile-v1
tar -czf dist/character-mobile-v1.tar.gz -C dist/character-mobile-v1 .
```

`CHARACTER_MOBILE_RELAY` 只用于构建时选定 Relay 地址。联调可以使用 `http://127.0.0.1` 的独立测试监听器。生产浏览器使用 HTTPS 和 WSS，所有 JS 及样式均随构建产物发布。

将已校验的静态产物放到 `/opt/character-mobile/releases/<checkpoint>`，由 root 写入并由 HTTPS 服务用户只读。原子切换 `/opt/character-mobile/current`，同一 Caddy 进程以独立站点服务两个域名。Cloudflare A 记录为 `character → 168.144.141.239`，仅 DNS。Relay 的 `CHARACTER_RELAY_WEB_ORIGIN` 设为 `https://character.junyuchen.ai`。Relay HTTP 允许这一个跨源的 `/v1/token` 和 `/v1/devices`，WSS 单独校验这个 Origin。新站点启用 ACME 和严格 CSP。更新阶段保留前一份站点、Relay release、环境文件及 Caddy 配置，用原子 symlink 和独立服务重启回滚。环境文件及 TLS 状态目录保持私有。 [Relay 运维手册](../relay/deploy/README.md)

## 手机安装与实机验收

1. 在手机打开 `https://character.junyuchen.ai`。iOS Safari 从分享菜单选择「添加到主屏幕」，若显示「作为 Web App 打开」则启用。Android Chrome 从右上角菜单选择安装 Web App，依照提示安装。通过主屏幕图标打开后再配对。也可直接在浏览器使用。 [Apple Safari](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios) · [Android Chrome](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid)
2. 确保 Mac 上的 Character OS 开着，在「设置 → 通用 → Character Network」启用远程访问并生成一次性码。手机点「开始配对」，输入配对码，在 Mac 上核对相同指纹并批准。配对与设置界面均以本地化权限名称展示：日常聊天保留「状态与聊天读取（`read`）」与「对话与会话模型（`chat`）」；要准备自主项目、审批执行、项目控制、管理共享记忆、读报告、改全局默认模型和下载交付物，按需追加 `prepare`、`approve`、`control`、`memory`、`reports`、`preferences` 和 `artifacts`。
3. 发一条短消息再追问一次。在 Mac Studio 打开同一聊天核对历史与模型。查看 Workspace 的设备、Agent 状态与额度。
4. 在 Workspace 准备一个范围明确的小型只读项目，核对授权卡再批准。切到后台或关闭网页，重新打开后查看同一项目的阶段、最终回执、报告和允许下载的交付物。测试系统键盘弹出时的输入栏和安全区域。
5. 在 Mac 撤销这个浏览器的客户端权限，重新连接应提示配对失效。保留日常使用的配对可单独重新生成。

## 数据和权限

- 浏览器使用 IndexedDB 存储 AES-GCM 加密的配对记录和不可导出的 Web Crypto 密钥。仅同一站点的可信脚本可用该密钥解密。退出时删除配对。短期访问令牌在内存中使用。用户清除站点数据后需重新配对。
- 浏览器本地偏好仅保存主题、所选聊天 ID、上次在线时间及每台设备的事件游标。业务快照只留在当前页面内存。Service Worker 仅缓存列明的同源静态资源。网页离线时显示连接状态，正在运行的项目由 Mac 继续执行。
- Caddy 静态站点禁止外部脚本与嵌入。Markdown 禁用原始 HTML 和远程图片。外部链接需点击。下载读取已完成项目的批准文件清单，由独立 `artifacts` 权限、记录身份、普通文件校验和 2 MiB 上限约束。同一文件变更后需要回 Mac 查看。
- `preferences` 范围用于修改同一份 Mac 默认模型，聊天的绑定沿用 `chat`。移动端编辑与重新生成只作用于最新普通对话轮，现有项目和权限卡按各自流程处理。仅已公开的记忆可远程查询，移动端可将现有条目改为仅 Mac 可见。
