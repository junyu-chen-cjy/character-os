# Phase 9.7 · 以 Architecture Studio 为主工作空间

在 `3e3e2bb1` 上重建桌面前端。默认启动进入架构画布，已有项目恢复最近一次选择，空资料目录展示空画布和新建项目入口。已有启动页偏好继续生效。

## 窗口与组件

- `src/workbench-window.js` 负责原生标题栏和视图挂载。`src/shell/` 仅承载原型的 52 px 图标栏和弹出后的收回提示。正常状态下导航视图的原生边界止于业务区左缘。没有横跨业务区的透明拖拽层。主窗口、弹出窗口及单独打开的 Chat 都由系统标题栏处理拖动及红黄绿按钮。
- `src/architecture-studio/index.html` 与图标栏共用 `design/architecture-studio/` 的 tokens、样式和图标。画布沿用原型的 DOM、canvas.css 和中英文词典。`viewport.js` 从原型 canvas.js 提取三层定位、自由拖动、贝塞尔路径、聚焦、关系筛选、缩放、小地图和拖放。正式页面不加载 mock-data.js 或原型的模拟控制器。新手教程保持独立演示。
- Chat、Workspace、Memory、Settings 复用现有业务视图和各自的 preload，切换及弹出时移动原 WebContentsView，避免复制页面与会话。Workspace 下保留总览、会话、项目、额度和遥测。桌面伙伴仍在设置中独立启停，本次未调整角色资源、状态映射、行为或动画。

## 状态与权限

`studio.js` 通过 `architecture.command` 读取 `src/mas/studio-control.js` 的项目、角色库、模型、工具、蓝图和运行快照。层级、绑定、连线和指令调整都经过原版本和差异确认。连线表示有向通信权限。执行时使用该运行的 graph.edges 区分管理、所有权及通信。消息直接取自消息总线的运行投影，支持按实际消息类型筛选、悬停定位与详情查看。

历史记录锁定运行和项目版本。回放按已记录事件索引查看，画布显示该运行保存的拓扑，不推测任意时间点的完整状态。选择“返回实时”才回到最新运行。自动规划和自动对照实验未接入，界面说明限制。指令框支持既有有限句式。自由布局只保存为当前视图状态，不修改项目授权或组织关系。

## 验收记录

对照原型 `#/canvas/atlas` 的截图检查了图标栏、项目树、分层画布、节点、检查器和通信区。正式截图取自隔离 Electron 实际视图，逐行拼接相邻的导航与内容像素，不含系统标题栏。中英文截图为通过正式预览和保存接口建立的六角色测试项目，项目内容保持原文。运行截图使用本地受控模型及额度输入，消息与任务由实际 Runtime 产生。

[中文深色](phase-9-7/studio-zh.png) · [英文浅色](phase-9-7/studio-en.png) · [窄窗口](phase-9-7/studio-small.png) · [运行及通信](phase-9-7/studio-live.png)

- `node --test test/workbench-window.test.js test/product-independence.test.js test/chat-studio.test.js` 共 18 项通过。
- `scripts/verify-workbench-electron.cjs` 在隔离资料目录验证受控组织、资源等待、暂停恢复、交接取消、授权连线、定向消息、回放只读、模块切换、弹出收回、状态保持及主题语言。没有调用真实 Provider。
- macOS 下设置 `STUDIO_MAC_INPUT=1` 运行同一 Electron 入口。测试在临时目录编译 `scripts/studio-click-mac.m`，通过 AppKit 为当前测试窗口投递鼠标移动、按下及抬起，检查目标元素和可信 pointerdown。42 次点击覆盖导航、Chat 收展、Workspace 总览、画布顶部、分层与自由布局、检查器、弹窗及窄窗口。可选 `WORKBENCH_SHOTS` 指向已有的本地截图目录。
- `scripts/verify-product-electron.cjs` 在全新临时 HOME 启动正式主进程，验证冷启动、恢复项目、两次桌面伙伴启停、本地状态服务、通知和自选启动页。未在日常数据中创建测试项目。
