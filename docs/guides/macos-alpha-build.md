# Character OS · macOS App Alpha 构建、安装与迁移说明

本文记录 **Character OS** Apple Silicon (`arm64`) 独立 macOS 应用（个人 Alpha 版）的构建、安装、数据迁移、系统权限与签名边界。

## 1. 应用身份与构建命令

- **应用名称**：`Character OS`（`Character OS.app`）
- **Bundle Identifier**：`ai.junyuchen.characteros`
- **当前版本**：`0.1.0-alpha.1`（见 `package.json`）
- **目标架构**：Apple Silicon `arm64`（保留 `x64` / Windows / Linux 构建脚本供后续扩展）
- **开发模式**：仍保留 `npm start`

### 可重复构建与快速部署命令

```bash
# 本地日常快速部署（仅构建 arm64 .app，跳过 DMG/ZIP；成功后停旧版、原子替换 /Applications/Character OS.app、启动并校验健康状态，失败自动回滚）
npm run deploy:mac

# 完整发行构建：Apple Silicon arm64 DMG + ZIP（输出至 dist/）
npm run build:mac:arm64

# 快捷仅构建 arm64 DMG
npm run build:mac:alpha

# 如需重新生成独立临时应用图标（纯 Node，无外部素材依赖）
npm run generate:icon
```

本机长期签名的配置与验证见[个人开发签名](#6-个人开发签名公证与发布边界)。

构建产物位于 `dist/`：

- `dist/mac-arm64/Character OS.app`
- `dist/Character-OS-<version>-arm64.dmg`
- `dist/Character-OS-<version>-arm64.zip`

## 2. 安装与升级

1. 打开 `dist/Character-OS-<version>-arm64.dmg`，将 `Character OS.app` 拖入 `/Applications`（或覆盖旧版 `/Applications/Character OS.app`）。
2. 从 **Finder / Launchpad / Spotlight** 直接启动 `Character OS`，无需打开终端，也无需依赖源码仓库目录。
3. **升级方式**：退出当前运行的 Character OS（菜单栏或右键菜单 → 退出），将新版 `Character OS.app` 覆盖至 `/Applications/Character OS.app` 后重新打开。所有设置与聊天记录存储在独立数据目录中，升级不会丢失数据。

## 3. 数据目录、自动迁移与回滚

- **正式版独立数据目录**：`~/Library/Application Support/Character OS/`
- **共享运行时与额度目录**：`~/.clawd/`（保存 4 类服务额度缓存 `account-quota.json`、本地状态服务端口 `runtime.json` 及 hooks 运行态）
- **旧开发版数据目录**：`~/Library/Application Support/clawd-on-desk/`（迁移过程**绝不修改或删除**）

### 首次启动自动迁移机制

首次运行 `Character OS.app` 且目标目录尚未初始化时，程序会自动执行幂等迁移（`src/user-data-migration.js`）：

1. 先在 `~/Library/Application Support/Character OS/migration-backups/<timestamp>/` 创建完整备份（含旧数据副本、`~/.clawd/account-quota.json` 快照及 `manifest.json` 回滚说明）。
2. 仅迁移应用自有数据（跳过 Chromium 缓存与进程锁）：
   - `clawd-prefs.json`（偏好设置、桌宠位置、语言、主题、窗口尺寸、自动展开开关等）
   - `chat/model.json`（模型配置：名称、Base URL、Model ID、推理档位、系统提示词）
   - `chat/history.json`（完整聊天记录）
   - `chat/delegations.json`（Agent 委托记录）
   - `chat/panel-state.json`（伴随式聊天面板记忆尺寸）
   - `chat/antigravity-model-cache.json`（Antigravity 模型观测缓存）
   - `gemini-quota-sync.json` 与 `themes/`
3. 写入 `migration-v1.json` 幂等回执；后续启动不会重复迁移或覆盖新数据。
4. **回滚方式**：退出 `Character OS.app`，原有开发版目录 `~/Library/Application Support/clawd-on-desk/` 完整保留未动；如需重置正式版数据，可删除或还原 `~/Library/Application Support/Character OS/`，也可直接从 `migration-backups/` 恢复。

### Keychain / `safeStorage` 加密密钥说明

- 正式版 `Character OS.app` 拥有独立的 macOS 应用身份（`ai.junyuchen.characteros`），与开发版 `Electron.app` 使用不同的系统钥匙串条目。
- 出于安全原则，迁移流程**绝不以明文导出或转移 API Key**。所有模型配置（名称、Base URL、Model ID、系统提示词等）会完整迁移，但若原配置保存了加密 API Key，首次在正式版使用密钥时，macOS 可能弹出钥匙串访问请求。打开模型配置本身不读取密钥。由旧身份加密且当前正式版确实无法读取的密钥，可在模型配置中重新输入。

## 4. Chrome Gemini 额度扩展（脱离源码仓库）

- 启动 `Character OS.app` 时，程序会自动将内置的 `extensions/gemini-quota/` 同步到永久目录：
  `~/Library/Application Support/Character OS/extensions/gemini-quota/`
- 可在 **设置 → 数据 → Gemini 额度 Chrome 扩展目录 → 打开文件夹** 一键在 Finder 中打开该目录，并在 Chrome `chrome://extensions` 中一次性加载。由于扩展 `manifest.json` 固定了 `key`，加载后扩展 ID 与 Character OS 本地桥接完全一致，不再依赖源码仓库路径。

## 5. 系统权限指引

1. **辅助功能（Accessibility）**：
   - 开发版授予给 `Electron.app` 的权限**不会**自动继承到 `Character OS.app`。
   - 首次使用时打开 **Workspace → Connections**，点击 **「打开辅助功能设置」**（或 **「在 Finder 中显示应用」**），在「系统设置 → 隐私与安全性 → 辅助功能」中勾选 `/Applications/Character OS.app`。
   - Ad-hoc 签名会随应用内容变化而改变 designated requirement。重建后遇到真实未授权时，为当前 `/Applications/Character OS.app` 重新授权。
2. **钥匙串（Keychain）**：保存或读取聊天模型 API Key 时，macOS 可能弹出钥匙串访问确认。核对对话框中的应用和钥匙串项目后，用系统提供的授权选项继续。
3. **文件与文件夹（Files & Folders）**：使用个人文件搜索（Spotlight / `mdfind`）访问桌面、文稿或下载目录时，macOS 会按需弹出标准系统确认框。

## 6. 个人开发签名、公证与发布边界

默认使用 Ad-hoc 签名。本机个人开发可以在「登录」钥匙串保留同一个自签名代码签名身份，和固定的 `ai.junyuchen.characteros` Bundle ID 一起复用。构建内容仍会改变 CDHash。能否保留 Accessibility 授权，以两个不同版本在同一台 Mac 的实测为准。

1. 在「钥匙串访问 → 证书助理 → 创建证书」中创建 `Character OS Local Development`。身份类型选「自签名根证书」，证书类型选「代码签名」，保存到「登录」钥匙串。使用自定义有效期时可选 1825 天并保留代码签名用途。
2. 运行 `security find-identity -v -p codesigning`。身份出现后即可签名。如果需要设置信任，由用户只在该证书的「代码签名」策略下设置，其他用途留在默认值。私钥留在本机钥匙串。
3. 首次在本地终端使用 `CHARACTER_OS_SIGN_IDENTITY='Character OS Local Development' npm run deploy:mac` 完成验证部署后，脚本会将证书名称持久化到仓库外的 `~/.config/character-os/local-signing.json`（权限 `0600`，不提交 Git）。此后直接运行 `npm run deploy:mac` 即可自动复用该稳定签名身份（优先级：`CSC_NAME` > `CHARACTER_OS_SIGN_IDENTITY` > 本地配置文件 > 默认 Ad-hoc；如需临时切回 Ad-hoc，可使用 `CHARACTER_OS_SIGN_IDENTITY=-`）。用户在钥匙串提示中核对证书和请求程序后亲自决定是否放行。
4. 第一版部署后，在系统设置为 `/Applications/Character OS.app` 授权一次。打开工作台，在「额度 → 连接」确认「辅助功能」显示「已授权」。记录 `codesign -d -r- '/Applications/Character OS.app'`、CDHash 和应用版本。
5. 用同一证书部署一个内容或版本不同的应用。重新读取 designated requirement，并在执行任何授权操作前检查正式版的辅助功能状态。版本和 CDHash 应不同，Bundle ID 与 designated requirement 应相同。授权仍为「已授权」才算通过这台 Mac 的验证。
6. 若证书流程卡住，使用普通的 `npm run deploy:mac` 保留默认 Ad-hoc 路径。签名身份切换或重建 Ad-hoc 产物后，macOS 可能要求重新授权。证书到期、遗失或替换也应重新验证。

[Apple 证书助理](https://support.apple.com/en-mide/guide/keychain-access/kyca8916/mac) · [Apple 代码签名与身份](https://developer.apple.com/library/archive/technotes/tn2206/) · [electron-builder 代码签名](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/)

- **本地部署**：`npm run deploy:mac` 打包、签名、安装并校验本机应用。发布与公证在这个命令中关闭。
- **未启用自动更新**：`package.json` 中 `publish: null`，不开启未经验证的自动更新弹窗或后台下载。
- **未来正式发布预留**：已预留 `build/entitlements.mac.plist` 与 `scripts/prepare-macos-signing.js`。未来获得 Apple Developer ID 后，只需配置 `CSC_LINK` / `CSC_KEY_PASSWORD` / `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` 并开启 `hardenedRuntime: true` 与 notarization，即可发布可公证的公开版本。
- **许可证与美术素材边界**：
  - 源码遵循 **AGPL-3.0-only**（保留 `LICENSE`、`NOTICE.md` 及上游 `rullerzhou-afk/clawd-on-desk` 归属与第三方声明）。
  - 独立临时应用图标（`assets/character-os-icon.icns`）由本仓库纯代码脚本原创生成，无版权限制。
  - **禁止公开分发当前 Alpha 包**：内置桌宠主题素材（`assets/svg/*`、`themes/clawd`、`themes/calico`、`themes/cloudling`）受 `assets/LICENSE` 约束，仅允许个人非商业使用，**在下一阶段替换为完全原创角色资产前，不得公开上传或发布安装包**。

## 7. 跨 Mac 可移植性与兼容性说明

- **支持架构**：当前 `arm64` 包（`Character-OS-0.1.0-alpha.1-arm64.dmg`）仅适用于 **Apple Silicon Mac（M1/M2/M3/M4 系列）**；**Intel Mac** 需单独使用 `npm run build:mac:x64` 构建 `x64` 版本（本包原生二进制均为纯 `arm64` Mach-O）。
- **最低系统版本**：`LSMinimumSystemVersion = 12.0`（macOS Monterey 12.0 及以上）。
- **系统依赖**：App 本身**不依赖**源码仓库、终端、`npm`、Homebrew 或 Python，原生 `koffi.node` 仅链接系统自带的 `/usr/lib/libc++.1.dylib` 与 `/usr/lib/libSystem.B.dylib`。
- **外部软件按需依赖**：
  - 聊天功能：仅需用户在聊天面板中配置兼容 OpenAI 格式的 API Endpoint 与 Key。
  - Codex / Antigravity 委托与额度：需要对应客户端/CLI 已安装（未安装时优雅提示，不影响应用启动和其余功能）。
  - Claude / Codex 外部 Hook 脚本：若启用本地 Hook，仍需目标机安装 `node`（macOS Finder PATH 已自动探测 Homebrew / `/usr/local/bin` / nvm）。
  - Gemini 日常聊天额度：可选安装随包同步的 Chrome 扩展（**设置 → 数据 → Gemini 额度 Chrome 扩展目录**）。
- **其他 Mac 首次安装与 Ad-hoc 签名注意**：
  - 由于当前未经过 Apple Developer ID 签名与公证，通过网络传到另一台 Mac 时（携带 `com.apple.quarantine` 隔离属性），首次打开会触发 macOS Gatekeeper 拦截（「无法验证开发者」或「已损坏」提示），用户需在「系统设置 → 隐私与安全性」手动允许或在访达右键打开（不建议关闭全局 Gatekeeper）。
  - 首次使用 Agent 桌面控制时需在「系统设置 → 隐私与安全性 → 辅助功能」勾选 `Character OS.app`。
  - 注：当前仅完成了隔离用户环境模拟测试，**尚未在另一台真实 Mac 上做跨设备实机验证**。

