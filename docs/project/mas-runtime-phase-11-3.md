# Phase 11.3 · Organization Studio 正式前端

基线为 `8742845d`。正式页面位于 `src/architecture-studio/`，视觉基准为 `design/org-studio/`。发布使用正式目录内的样式和线性图标，按 `tokens.css`、`style.css`、`space.css`、`studio.css`、`polish.css` 的顺序加载。继续复用早期 Architecture Studio 的图标和翻译词典。正式入口不加载原型的项目、角色、会话、计时器或模拟执行脚本。

## 入口与状态归属

- `main.js` 继续交给 `workbench-window.js` 管理窗口，沿用 `architecture` 标识、用户选择的启动页和深链接。默认组织视图使用完整的 WebContentsView。原生标题栏承载 macOS 窗口按钮及拖动，内容区响应画布手势。辅助页保留返回组织、独立窗口、语言与外观操作。
- `organization.js` 负责项目面板、Dock、目标、角色卡与工具栏。`studio.js` 分发动作、显示差异、保存、刷新。`preload.js` 通过 `architecture-window.js` 校验调用来源，`mas/studio-control.js` 提供项目、角色、运行和调度快照。创建、改名、编辑、应用模板和发起规划共用原有数据存储与权限检查。涉及架构变更时预览后按版本和哈希提交。
- 进入组织时从未归档项目中恢复最近项目，无项目时可按目标选择自动、模板或手动组队。归档以既有版本存储中的 `project-listing` 记录单独计版，冲突时拒绝旧写入。运行中、调度未结或正在规划的项目不得归档。归档不取消执行，也不删除历史。
- `localStorage` 的 `as-project` 记录最近项目，`org-layout:<项目 ID>` 保存视图偏好和自由拓扑坐标。分层位置由角色层级和排列顺序确定。`viewport.js` 只使用完整画布尺寸，按世界坐标绘制节点和有方向的关系。边栏、检查器、目标和工具栏独立叠加。拖动自由节点时保留当前相机，避免重建检查器时按新的包围盒自动居中。切换视图不写入角色规格或运行图。

## 运行与授权

- 角色库和团队模板复用 `library.js`，自动组队复用 `planner.js`。角色检查器保留高级绑定、工具和权限。任务设置分别维护依赖、委派、通信和子代理归属。项目菜单可查看版本差异、运行历史、演化和资源策略。
- `observer.js` 和 `evolution.js` 依据实际运行版本、实例、事件和任务回执展示进展。团队通信抽屉提供事件筛选与只读回放。角色对话按绑定键定位实例与任务。尚未派发的受支持任务允许追加指导，实时指导要求精确的原会话和控制能力。没有可用通道时展示限制。审批、交接、暂停、恢复和返工继续服从[既有运行边界](mas-runtime-phase-11-2.md)。退出时在首次异步等待前同步提交执行退出标记。
- 顶部 AI 连接读取注册表的本机检测结果与集成状态。运行授权在派发时核验。遥测、额度和外部会话使用原 Dashboard 数据。设置中的模型入口打开既有模型配置，凭据仍由原服务保存。项目预算和备用授权留在项目菜单，界面不会主动将订阅切换到付费 API。
- 个人 Agent 打开完整 Chat Studio。聊天历史、记忆、工具和流式响应继续归 ChatService。项目成员指导不创建个人会话。设备与跨设备通信沿用通用设置，桌面伙伴仍为可选客户端。

## 验收与边界

使用 `node_modules/.bin/electron scripts/verify-planner-electron.cjs` 的默认、`--library`、`--observer`、`--evolution` 四种受控模式，以及 `scripts/verify-workbench-electron.cjs`。不使用订阅开关。运行以下命令可在隔离 HOME 中复验正式应用，需 macOS 图形会话。

```sh
set -e
root=$(mktemp -d /private/tmp/character-product.XXXXXXXX)
mkdir "$root/home"
for phase in seed restore; do
  HOME="$root/home" CFFIXED_USER_HOME="$root/home" VERIFY_ORGANIZATION="$phase" \
    node_modules/.bin/electron scripts/verify-product-electron.cjs
done
```

脚本比较画布、节点、泳道、目标、工具栏的矩形、SVG 路径和相机变换。覆盖鼠标拖动、平移、缩放、分层与自由拓扑、深浅主题和窄窗口。第二次启动复核角色、关系、版本和最近项目。

本轮保留遥测、设置、完整聊天和部分高级编辑器原有页面，尚未全部套用新视觉。设备入口沿用既有设置，未新增远端控制页。没有新增厂商适配器或通用实时对话能力。受控测试只证明本地调用链，真实厂商登录、订阅执行、付费账单和端到端交付质量仍需分开验收。
