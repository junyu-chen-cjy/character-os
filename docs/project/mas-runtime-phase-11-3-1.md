# Phase 11.3.1 · Organization Studio 完整前端迁移与视觉验收纠偏

基于 `b0921e99`（回滚基线保持 `8742845d`），分支 `feature/character-mas-runtime-v1`。

以 Claude 独立设计原型（`design/org-studio/` + `polish.css`）为视觉与交互基准，以正式应用现有 MAS Runtime、版本化存储、模型与凭据安全存储、设备网络与权限治理为业务基准，完成全量二级浮层、检查器、库面板与统一设置中心的正式前端迁移。

## 1. 迁移范围与关键改造

| 界面 / 能力 | 迁移结果 | 关键源码 |
|---|---|---|
| 全局样式与焦点系统 | 消除 `#projectSearch` 双重蓝框、消除 `#projectMenu` 与对话框关闭按钮的直角蓝色聚焦框、清理旧版 `.live-list .tr > span` 重叠规则、统一 `#sheet` 与 `.modal` 圆角/阴影/表单控件 | [polish.css](../../src/architecture-studio/polish.css)、[studio.css](../../src/architecture-studio/studio.css) |
| 项目菜单（一级 6 项） | 恢复原型简洁结构：行内项目改名、`项目设置`、`保存为团队模板`、`版本与回放`、`更多操作`、分隔线 + `归档项目`；低频项归入「版本与回放」与「更多操作」 | [organization.js](../../src/architecture-studio/organization.js) |
| 项目设置 | 主页对齐原型（订阅偏好、单次/累计 API 预算、备用 API 开关、跳转模型与 API）；高级配置按用途分入「架构与权限」与「调度与演化」，UUID/目录收拢至折叠区 | [studio.js](../../src/architecture-studio/studio.js) |
| 角色库与角色详情 | 右侧浮动双列角色卡片（搜索、筛选胶囊、彩色角色标识、我的角色/预置分组）；点击卡片进入右侧角色详情（预置只读+复制自定义，自定义直接编辑、5 项中文权限胶囊、高级折叠） | [library.js](../../src/architecture-studio/library.js)、[tools-catalog.js](../../src/architecture-studio/tools-catalog.js) |
| 团队模板与模板详情 | 右侧浮动双列拓扑卡片，由真实 `slots` + `links` 动态生成 SVG 组织缩略图；点击进入模板详情查看成员分工、应用到当前项目（含差异确认）或新建项目 | [library.js](../../src/architecture-studio/library.js)、[tools-catalog.js](../../src/architecture-studio/tools-catalog.js) |
| 画布成员检查器 | 重构为单栏原型结构，清晰区分「项目成员实例」与全局角色库定义；支持行内编辑+脏态条预览保存、真实支持档位/工具授权、托管子代理与厂商内部子代理分治、任务关系与运行态审批卡 | [studio.js](../../src/architecture-studio/studio.js)、[observer.js](../../src/architecture-studio/observer.js) |
| AI 连接浮层 | 卡片式呈现 Codex / Antigravity 真实多维状态（安装/运行、观测启用/暂停/未安装、额度信号/登录未验证、程序化按任务授权/受限模式、异常状态），附带启动/启用观测与管理入口，明确声明观测 ≠ 执行授权 | [organization.js](../../src/architecture-studio/organization.js)、[main.js](../../src/main.js) |
| 统一设置中心（方案 A） | 右侧 Dock 快捷菜单直接呼出画布中央毛玻璃统一设置浮层（通用、模型与 API、智能体连接、工具与 MCP、个人记忆、桌面伙伴、设备与网络、数据管理、关于），关闭后画布世界坐标 0 偏移 | [settings-center.js](../../src/architecture-studio/settings-center.js)、[architecture-window.js](../../src/architecture-window.js)、[main.js](../../src/main.js) |
| 工具与 MCP 重构 | 纳入统一设置中心「工具与 MCP」，按内置工具 / MCP 服务 / 技能 / 厂商能力 4 类卡片展示；提供准确中英文名称与说明（如 `text_digest` → 文本校验摘要），技术 Schema 折叠，零文字重叠；明确区分全局工具、项目上限与角色权限 | [tools-catalog.js](../../src/architecture-studio/tools-catalog.js)、[settings-center.js](../../src/architecture-studio/settings-center.js) |

## 2. 真实后端约束与诚实适配说明

1. **客户端登录与执行授权**：本机探测只能确认安装/运行、观测集成以及是否收到厂商配额信号，不能代表已完成任务执行授权；外部执行始终按任务单独确认，界面不模拟或伪造授权状态。
2. **角色 5 项权限胶囊**：`读取文件`、`编辑文件`、`运行命令`、`联网`、`动用 API 额度` 严格映射到真实底层能力（如 API 角色强制无 Shell 与无联网、副作用工具受只读/审批约束；外部客户端能力受限于厂商沙箱，无法由提示词强制执行）。不支持的项置灰并说明边界，不伪装成已强制生效开关。
3. **项目 API 预算语义**：后端执行的是按次调用上限（单次运行 0–6 次、项目累计调用上限），未替换为虚假的美元金额或模拟 Token 滑块。
4. **独立设置窗口兼容**：`src/settings.html` 继续保留以兼容工作台直接模块入口及既有验证；Organization Studio 默认全部走统一设置中心，不离开组织画布。
5. **macOS Keychain 与 AX 防阻塞修复（含 11.3.1 补丁）**：`settingsHost.bundle()` 改走 [settings-models-bundle.js](../../src/settings-models-bundle.js)（内部调用 `chatService.coreModels()` + `chatService.activeProfile()`），既避免读取阶段触发 `safeStorage.isEncryptionAvailable()` 钥匙串弹窗，也避免在存在非空聊天历史时因未传 `renderedCache` 导致模型列表回落为空（写入/解密仍严格走 `requireSecureStorage()`）；所有隔离 Electron 测试入口与子进程统一通过 `test/helpers/electron-mock-keychain.js` 启用 `--use-mock-keychain`（严禁进入正式 `src/`）；`localConnections` 按需触发并加 4 秒超时回退缓存，避免冷启动或快速退出时 macOS Accessibility Worker 竞态。

## 3. 验证与部署记录

- **语法与定向测试**：全部 10 个改动脚本 `node --check` 通过；`node --test --test-concurrency=2 test/mas-studio.test.js test/workbench-window.test.js test/chat-studio.test.js` 26/26 通过。
- **隔离 Electron 真实交互验收**（无真实付费 API / 额度消耗）：
  - `./node_modules/.bin/electron scripts/verify-planner-electron.cjs` 全部 4 种模式（默认 Planner、`--library`、`--observer`、`--evolution`）通过。
  - `./node_modules/.bin/electron scripts/verify-workbench-electron.cjs` 通过（五模块、项目设置、受控混合运行、回放、主题/语言与弹出收回）。
  - `VERIFY_ORGANIZATION=seed` 与 `restore` 连续冷启动通过：真实项目/角色/关系持久化、缩放/自由拖动/窄屏深色英文/统一设置中心开关前后画布世界坐标 0 CSS px 偏移。
- **视觉对照验收**：隔离 Electron 1360×840 实拍全部关键页面并与 `design/org-studio/` 原型对照，确认无双重蓝框、无直角聚焦框、无工具列表文字重叠、无旧版技术表单残留。
- **正式 Mac App 部署**：`npm run deploy:mac` 沿用 `Character OS Local Development` 签名部署至 `/Applications/Character OS.app`（designated requirement 不变、CDHash `c76f4351d1214ca1f5df30a1c72788d46ce32915`、4 个 Helper 验签通过、PID `25698`、`GET http://127.0.0.1:23333/state` HTTP 200）；13 个核心文件与 `app.asar` 逐字节一致，未打包独立原型；`chat/model.json` 与 `chat/history.json` SHA-256 部署前后完全一致。
