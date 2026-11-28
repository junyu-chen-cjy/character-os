# Character OS · macOS App Alpha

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
