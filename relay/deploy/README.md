# Character Relay · 新加坡 VPS 运维手册

## 部署布局

| 项目 | 配置 |
| --- | --- |
| 公网入口 | `https://relay.junyuchen.ai`，WebSocket `wss://relay.junyuchen.ai/v1/connect` |
| DNS | Cloudflare `A relay → 168.144.141.239`，仅 DNS，自动 TTL |
| HTTPS | 独立 `character-relay-https.service`，Caddy 使用 ACME 签发并续期 |
| Relay | 独立 `character-relay.service`，上游 `127.0.0.1:8787` |
| 应用 | `/opt/character-relay/releases/<checkpoint>`，`current` 指向当前版本 |
| 运行时 | `/opt/character-relay/runtime/` 下的 Node 24 和 Caddy，独立于系统运行时 |
| 配置 | `/etc/character-relay/relay.env`（root，`0600`），`Caddyfile`（root 和 HTTPS 服务组，`0640`） |
| 状态 | `/var/lib/character-relay/relay.sqlite` 与 `/var/lib/character-relay-https` 分别由对应服务用户持有，目录 `0700` |

安装时保留包内目录结构，用发布方的 SHA-256 校验 bundle、Node 和 Caddy。新建两个同名单独系统用户，应用和运行时由 root 持有。使用该版本的 Node 与 npm 在解包后的 `relay` 目录执行 `npm ci --ignore-scripts --omit=dev`。以 [Relay unit](../character-relay.service) 为模板，将 `WorkingDirectory` 改为 `/opt/character-relay/current/relay`，`ExecStart` 改为 `/opt/character-relay/runtime/node /opt/character-relay/current/relay/server.js`。HTTPS 使用同目录 [systemd unit](character-relay-https.service) 和 [Caddyfile](Caddyfile)。

从 [环境变量模板](../character-relay.env.example) 创建 `relay.env`。把正式 App Settings 显示的设备 ID 放入 `CHARACTER_RELAY_DEVICE_IDS`，使用 HTTPS origin，启用 `CHARACTER_RELAY_TLS_PROXY=1`。新增或移除允许的设备后只重启 Relay。第一次切换 origin 时，App 需要先撤销原 origin 的有效配对，并生成新安装身份。新的客户端必须在 Mac 上进行指纹核对和批准。

网络入口占用 TCP 80、443。80 用于 ACME 验证和 HTTPS 重定向。将 DNS 指到 VPS，确认现有主机和云防火墙允许这些端口，再启动 HTTPS。现有 SSH 和 Xray 保持原有服务及端口。Caddy 只转发 `/healthz`、`/v1/token`、`/v1/devices` 和 `/v1/connect`，禁用管理入口和访问日志。应用层密文通过 WebSocket 传输，Caddy 终止 TLS 时只接触路由信息、TLS 内的路由凭据和密文。Relay 在反向代理后按本地代理来源共享 HTTP 与握手限额，适用于当前单设备拓扑。 [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)

## 启动与检查

```sh
systemd-analyze verify /etc/systemd/system/character-relay{,-https}.service
systemctl daemon-reload
systemctl enable --now character-relay
curl --fail http://127.0.0.1:8787/healthz
systemctl enable --now character-relay-https
curl --fail https://relay.junyuchen.ai/healthz
systemctl show character-relay character-relay-https -p ActiveState -p NRestarts \
  -p MemoryCurrent -p CPUUsageNSec -p TasksCurrent
journalctl -u character-relay -u character-relay-https -n 50 --no-pager
```

`/healthz` 的 200 表示入口和 Relay 已启动。设备在线需通过配对客户端的 `devices` 独立核对。停止公网入口可单独 `systemctl stop character-relay-https`。需要停止全部 Relay 服务时先停 HTTPS。Mac 保留项目运行状态，服务恢复后设备自行重连。避免开启访问日志、请求正文转储或 WebSocket 帧跟踪。

证书由 Caddy 维护。用 `journalctl -u character-relay-https` 检查证书维护及 ACME 续期窗口，用 HTTPS 探针核验证书链和主机名。生产证书已在独立 HTTPS 服务重启后从持久化目录重新加载，续期窗口已取得。进入续期窗口后核对首次实际续期。保留 `/var/lib/character-relay-https` 可以让服务重启继续使用现有证书。

## 备份、升级与回滚

以 root 在 VPS 上使用 Node 24 的 SQLite 在线备份。备份目录和文件维持仅管理员可读，使用安全渠道存放到主机外。保留 `relay.env` 和 Caddyfile，证书目录含私钥，按单独的秘密材料备份或由 ACME 重新签发。

```sh
umask 077
install -d -m 0700 /var/backups/character-relay
backup="/var/backups/character-relay/relay-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
/opt/character-relay/runtime/node - "$backup" <<'JS'
const { DatabaseSync, backup } = require('node:sqlite');
const source = new DatabaseSync('/var/lib/character-relay/relay.sqlite', { readOnly: true });
backup(source, process.argv[2]).then(() => {
  const saved = new DatabaseSync(process.argv[2], { readOnly: true });
  const { quick_check: result } = saved.prepare('PRAGMA quick_check').get();
  saved.close();
  if (result !== 'ok') throw new Error('Relay backup failed the SQLite integrity check');
}).catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => source.close());
JS
```

升级时先备份，记录当前 `readlink -f /opt/character-relay/current`，把新包和其锁定依赖安装到新的 root 所有 release 目录。在同一文件系统用临时符号链接和 `mv -T` 原子切换 `current`，重启 `character-relay`，验证回环和公网健康、设备在线及游标恢复。版本回滚使用同样方式指回旧 release。需要数据库回滚时先停止 Relay，将原数据库和附带的 `-wal`、`-shm` 移到管理员私有目录，安装已核验的备份为 `character-relay:character-relay`、`0600` 后重启。Mac 重连时会同步当前客户端状态，旧访问令牌会重新签发。

## 手机浏览器接入

复用 [Network SDK](../../src/network/character/client.js) 与 [连接协议](../../docs/project/character-network-v1.md)。浏览器打包、聊天、Workspace、项目审批和移动端验收入口见 [Mobile Web App 接入基线](../../docs/project/character-mobile-web-handoff.md)。

当前 Relay 只接收自身 HTTPS origin 或无 Origin 的独立客户端。若把受信任的移动前端放在 `character.junyuchen.ai`，需先确定跨源方案，包含浏览器 CORS 预检和 WebSocket Origin 的准确匹配，或由受信任的前端 HTTPS 入口提供同源路由。部署前需明确 SDK 代码交付的信任边界，避免由仅负责密文转发的服务器任意替换客户端脚本。配对密钥与刷新凭据保存在客户端私有存储，Mac 继续负责配对和项目决定。
