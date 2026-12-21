# Character OS · 产品边界与开放准备

2026-12-17 · Phase 9.6，基于 `7fe3dc66`。Character OS 的核心是可设计、可监督、可恢复的混合智能体组织。Software Factory 是首个应用方向。已有[生产实验](mas-runtime-phase-9-5-2.md)覆盖有明确工程边界和客观验收合同的项目。任意工程的全自动生产仍是长期目标。

Phase 11.3 起，主界面直接进入组织项目。窗口宿主继续管理原有模块的生命周期、独立窗口与深链接。个人 Agent、遥测、外部会话、记忆与设置按需打开，从辅助页面可以返回组织。旧版工作区的总览和厂商项目不再出现在嵌入式导航中。

## 模块与开放范围

| 边界 | 仓库入口 | 当前能力与后续开放条件 |
|---|---|---|
| Character OS Core | `src/main.js`、`src/character-runtime.js`、`src/workbench-window.js` | 本地应用生命周期、服务装配、统一窗口。内部基础设施 |
| MAS Runtime | `src/mas/runtime.js`、`hybrid-organization.js`、`society.js`、`store.js` | 任务、依赖、交接及治理的权威状态。保留内部接口 |
| [Organization Studio](mas-runtime-phase-11-3.md) | `src/architecture-window.js`、`src/architecture-studio/`、`src/mas/studio-control.js` | 可独立开放画布、角色库和模板。对外共享需隔离项目实例、审批、密钥及私有记忆 |
| Provider 与 Driver | `src/mas/native-provider.js`、`programmable.js`、`api-harness.js` | 依实际厂商能力执行。桌面会话接管、后台派发和终态证明存在差异 |
| Resource 与 Telemetry | `src/telemetry/quota-intelligence.js`、`src/quota-refresh-manager.js`、`src/mas/resource-scheduler.js` | 只读额度视图适合独立开放。保留来源、估算及共享池语义，不转交凭据 |
| Chat 与 Memory | `src/chat-service.js`、`src/memory/core.js` | 日常单智能体聊天及本地记忆，组织只能读取获准共享的数据 |
| Desktop Companion | `src/pet-window-runtime.js`、`src/theme-loader.js`、`themes/orbit/` | 按需启用。主题接口与组织角色身份分离。外部角色仍须独立确认授权 |
| Core API 与 Network | `src/core-api.js`、`src/network/character/` | 保留现有本地服务和已授权连接。公开服务前复核身份隔离、数据范围和对应源码入口 |
| Software Factory | `src/mas/source-workspace.js`、`source-acceptance.js`、`handoff.js` | 限定项目试验。普通源码工程、文件数量限制、通用构建合同和桌面 Native 写入接管仍待验证 |

## 主窗口、会话与兼容性

`openStartupPage` 默认选择 Architecture。首次无项目提供新建入口。有项目时检查 `as-project` 是否仍在当前项目列表，否则打开列表首项。只读取当前快照，不创建角色、不触发模型。设置中的启动页覆盖上次窗口停留页，显式启动参数优先。五个模块仍由工作台托管，独立窗口由用户触发。

`startDesktopCore` 仅执行一次，注册菜单、IPC、监听器、恢复和维护任务。遥测、资源唤醒、调度恢复、记忆与网络随进程启动。`desktopCompanion` 默认为关。`mountCompanion` 创建展示窗、输入窗、菜单辅助窗及动画定时器。`unmountCompanion` 保存位置并销毁这组窗口和专属轮询。通知可改用屏幕工作区定位。关闭工作台保留后台进程，明确退出才清理核心服务。

这是同进程内的生命周期分离。主题状态、部分几何辅助、IPC 和设置仍由主进程共享。桌宠音效、光环和跟随效果需要渲染窗。默认使用原创 Orbit；保留历史主题偏好与本地用户主题。沿用 `ai.junyuchen.characteros`、正式 `Character OS` 数据目录、开发目录 `clawd-on-desk`、`clawd-prefs.json`、`~/.clawd`、旧 hook 身份及 `clawd://` 协议。参见[资源及法律边界](../../RESOURCE-NOTICES.md)。

## 验收与限制

- 361 项定向用例通过。覆盖偏好、设置 IPC、菜单、工作台、主题、权限、Discord、产品打包与图标路径。只计不同用例。
- `scripts/verify-product-electron.cjs` 在全新临时 HOME 使用正式主进程。验证默认无桌宠、创建隔离项目、重载恢复同一画布、选择其他启动页、两轮开启与销毁、持续访问同一 `/state`、注入本地只读通知及正常退出。未向真实 Agent 派发。
- `scripts/verify-workbench-electron.cjs` 通过隔离 Electron 的五模块切换、弹出回收、语言、外观及受控混合运行视图。没有重复软件生产验收。
- macOS arm64 本机证书部署，签名要求保持，正式监听返回 HTTP 200。核对 ASAR 白名单、关键源码、声明、两条本地预览图标及部署前后模型配置摘要。未实测 Windows/Linux 分发、正在执行的真实任务跨开关、远程设备和真实额度恢复。
