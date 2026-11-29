# Character OS · Character Telemetry v1

分支 `feature/character-telemetry-v1` 基于 `main` 的 `591e6c8f`（`v0.1.0-alpha.1`）。六个 Git checkpoint 依次覆盖数据源与核心、Codex、模型 API、Antigravity、界面、持久化与验收。

## 已交付

- Workspace 新增遥测页，包含实时概览、60 秒可见输出曲线、Agent 明细、今日 / 7 天 / 30 天历史，以及客户端、模型、推理档位、项目筛选。
- 桌宠悬停保留四类额度。运行中的 Agent 有最新原生消耗或可见输出样本时，才显示紧凑摘要。通用设置提供悬停遥测开关。
- SQLite 保存在正式应用数据目录的 `telemetry-v1/history.sqlite`，上限为最近 30 个本机日或 100,000 条用量与计时记录。每批记录和文件游标一起提交。存储包含计数、时间和归属元数据，采集过程中没有网络上报。
- 数据口径和已验证版本见 [Character Telemetry](docs/project/character-telemetry.md)。

## 数据源口径

| 数据源 | 原生计数和本地测量 | 估算 | 暂不可用 |
| --- | --- | --- | --- |
| Codex | 支持 Desktop / CLI 本地 rollout 的输入、缓存、输出、推理和总 Token。缓存命中率由已知分子分母计算。有记录时展示窗口和回合 TTFT | 用最近一次请求量估算上下文占用，有消息时序时估算已完成消息的平均可见输出速率 | 当前本机第三方会话的实时可见流。已安装 App Server 协议有相关通知，但没有无需接管现有会话的订阅入口 |
| Antigravity | Desktop 2.35.2 和 IDE 2.9.0 的日志可获取未缓存输入、缓存读取和输出。合成总输入、总量与命中率。模型、推理档位依日志字段 | 无 | 本机样本中的推理拆分、窗口上限与占用率、TTFT、实时及平均可见吞吐。CLI 1.5.18 已安装，未发现可用于验收的 CLI 生成日志 |
| Character OS 模型 API | 支持请求开始、结束、首个有效输出、成功、失败、取消、重试和独立工具回合计数。真实 Token 字段取决于服务商返回的 usage | 可见 SSE 文本近似换算 Token，计算实时与平均吞吐 | 缺少 usage 时的 Token 字段、供应商未提供的上下文窗口和模型内部推理速率 |

## 2026-11-29 macOS 验收

| 检查 | 结果 |
| --- | --- |
| Codex Desktop 真实开发会话 | 持续写入，无额外 Codex 调用。抽查 4 个会话的 108 条原始 request usage，输入、缓存、输出、推理、总数及时间戳全部一致。重启后仍有新记录入库 |
| Antigravity Desktop / IDE | 1,018 个唯一生成步骤的原生计数全部一致，去掉 467 条跨客户端镜像 |
| 持久化 | 正式应用换版重启前抽取的 20 条历史记录全部可读。重新启动后健康接口返回 HTTP 200 |
| Workspace 与额度 | 正式版 GUI 确认遥测导航、真实 Agent 数据、缺失状态、30 天趋势和四个筛选入口。总览照常展示四类额度，通用设置出现悬停遥测开关 |
| 聊天及工具链 | 定向测试验证 SSE 用量与可见输出分开计量、工具回合、重试和取消。正式版模型面板触发 macOS Keychain 授权等待，实机 API 请求与可见曲线仍待验证。未重发真实 Agent 委托任务 |
| 自动化 | 39 项定向测试全部通过。完整套件为 15,858 通过、323 失败、17 取消、99 跳过，基线有 324 项失败。按测试名称比对无新增失败 |
| 部署 | `npm run deploy:mac` 成功安装 `/Applications/Character OS.app` 并完成签名与本地健康检查，沿用现有用户数据目录 |

## 上一阶段 · macOS App Alpha

分支 `feature/macos-alpha-packaging`（基于 `feature/agent-orchestrator-v1` `a178fe93`）。

## 本轮完成内容

- **独立 macOS App 封装（Apple Silicon `arm64`）**：
  - 应用名 `Character OS`（`Character OS.app`），Bundle ID `ai.junyuchen.characteros`，版本 `0.1.0-alpha.1`。
  - 纯代码生成独立临时应用图标（`scripts/generate-character-os-icon.js` → `assets/character-os-icon.icns` / `.png` / `character-os-dock.png`）。
  - 复用 `electron-builder` 构建链，提供日常快速本地部署命令 `npm run deploy:mac`（`scripts/deploy-mac.js`：dir-only 快速构建 arm64 `.app`、校验后再停旧版及开发实例、原子替换 `/Applications/Character OS.app`、自动启动并校验 `127.0.0.1:23333/state`、失败自动回滚旧版），同时保留完整 DMG/ZIP 构建命令 `npm run build:mac:arm64` / `npm run build:mac:alpha` 与 `npm start` 开发模式；`publish: null` 暂不启用自动更新；预留 `build/entitlements.mac.plist` 供后续 Developer ID 签名与公证使用。
- **独立数据目录与安全迁移（`src/user-data-migration.js`）**：
  - 正式版 `Character OS.app` 使用独立目录 `~/Library/Application Support/Character OS/`（开发版 `npm start` 仍保留在 `~/Library/Application Support/clawd-on-desk/`，绝不修改或删除旧数据）。
  - 首次启动先创建完整回滚备份（`migration-backups/<timestamp>/`，含旧数据与 `~/.clawd/account-quota.json` 快照及 `manifest.json`），再迁移 `clawd-prefs.json`、`chat/model.json`、`chat/history.json`、`chat/delegations.json`、`chat/panel-state.json`、`chat/antigravity-model-cache.json`、`gemini-quota-sync.json` 与 `themes/`，并写入 `migration-v1.json` 幂等回执。
  - **Keychain / `safeStorage` 安全处理**：绝不明文导出密钥；检测到旧开发版加密密钥无法被新应用身份解密时，保留全部模型配置并在界面清晰提示重新输入一次 API Key（`src/chat-window.js`、`src/chat-renderer.js`）。
- **脱离终端运行的打包适配**：
  - `src/mac-env.js` 在启动最早期补齐 macOS Finder/Spotlight 缺失的 `PATH`（Homebrew、`/usr/local/bin`、`~/.gemini/bin`、`ChatGPT.app`/`Codex.app` 内置 `codex`、nvm 等），零阻塞 shell 启动。
  - 将 `src/agent-integration/**/*` 与 `src/antigravity-usage-worker.js` 加入 `asarUnpack`，并在 `platform-adapter.js` 与 `antigravity-usage-reader.js` 中显式解析 `app.asar.unpacked` 物理路径，确保原生 Koffi Worker 稳定运行。
  - `src/chrome-extension-sync.js` 自动将内置 Chrome Gemini 额度扩展同步到永久目录 `~/Library/Application Support/Character OS/extensions/gemini-quota/`，并在 **设置 → 数据** 提供一键打开入口，脱离源码仓库路径。
  - 菜单栏与右键菜单新增「重新启动 / Restart」，主进程增加未捕获异常日志与原生错误弹窗保护；Workspace 辅助功能卡片补充正式版首次授权提示。
- **安装与构建文档**：见 [docs/guides/macos-alpha-build.md](docs/guides/macos-alpha-build.md)。

## 实机验收摘要（`/Applications/Character OS.app`）

| 验收项 | 结果 |
| --- | --- |
| 原生包审计（`npm run audit:native-package`） | `darwin-arm64` 16/16 二进制全为 arm64 Mach-O，0 错误，Koffi 外来架构已裁剪（节省 25.3 MB） |
| 打包版 Koffi 原生冒烟测试 | `ok: true`，直接从 `app.asar.unpacked/.../darwin_arm64/koffi.node` 加载并完成 AppKit 原生调用 |
| DMG 校验与签名校验 | `dist/Character-OS-0.1.0-alpha.1-arm64.dmg`（129 MB）CRC32 校验 VALID；`/Applications/Character OS.app` `codesign --verify` 通过（Ad-hoc） |
| Finder/Spotlight 启动与单实例 | `/usr/bin/open -a "/Applications/Character OS.app"` 脱离终端独立运行；Spotlight 索引命中；`open -n` 保持单实例 PID 不变 |
| 数据迁移与退出重启持久化 | 6 项核心用户数据全部迁移至 `~/Library/Application Support/Character OS/`（含 4 条聊天历史与全部设置），回滚备份完整，旧 `clawd-on-desk` 零改动；退出并重新启动后健康检查 `200` 且数据完整保留 |
| Finder 最小 PATH 环境实测 | 补齐后正确定位 `codex`（ChatGPT.app）、`agy`（`~/.gemini/bin/agy`）、Homebrew 与 Spotlight `mdfind` 文件搜索；Chrome 扩展已同步至独立目录；主进程错误日志为空 |
| 单元测试 | `macos-alpha-packaging`、`phase-a-window-quota`、`agent-integration-v2`、`quota-cli-browser`、`menu-autostart`、`settings-i18n` 共 30 项定向测试全通过 |

## 已知限制

- 当前采用本机 Ad-hoc 临时签名（无 Apple Developer ID），未做 Apple 公证，仅限本机个人使用；每次重新打包覆盖 `/Applications/Character OS.app` 后需在系统辅助功能列表中重新勾选。
- 首次从开发版切换到正式版时，因 macOS 系统钥匙串应用身份隔离，需在模型配置中重新输入一次 API Key，以及在系统设置中为 `/Applications/Character OS.app` 单独授予一次辅助功能权限。
- 内置桌宠主题角色素材受 `assets/LICENSE` 限制，仅限个人使用，替换为原创角色前不得公开发行安装包。
