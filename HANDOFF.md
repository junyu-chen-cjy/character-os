# Character OS · 开发交接

## Phase 11.4.2 · 自由组织、原生执行与成果交付修正

基于 `73881026`，分支 `feature/character-mas-runtime-v1`。详见 [Phase 11.4.2 工程说明](docs/project/mas-runtime-phase-11-4-2.md)。

- **彻底解除团队固定限制**：移除 `studio-control.js`、`organization-adapter.js`、`studio-operations.js`、`organization.js` 与 `library.js` 中的 `LOCKED_TEMPLATE` 拦截及 `structureEditable` 历史运行锁死；手动团队、内置模板、AI 自动生成团队、历史已执行团队及在途 Hybrid 运行均支持版本化增删改角色与目标（`p.version + 1`），历史与在途 Run 快照锚定旧版本不失真。
- **修复最终成果交付链路与 Markdown UI**：只读复核本机真实 Run（`0a26ef2c` 单 DeepSeek 4,413 字已成功但前端未消费 `runSummary`；`1cf36720` 六成员 Codex 原始 `mas.v1` JSON 未解包）；`buildRunSummary()` 新增 `extractUserOutput()` 自动提取 `mas.v1` `judgment` / `mas.source.v1` `summary`、消除 `api-harness.js` 空响应占位符 `"(empty response)"`、显式区分 5 种交付状态（`delivered` / `intentionally-empty` / `failed` / `in-progress` / `missing`）；单 Agent 直接交付全文不增加总结调用，多 Agent 由终态综合角色交付并列出成员贡献与文件回执；前端新增 XSS 安全 `renderMarkdown()`、右侧抽屉「成果」页签（运行完成自动弹出）与升级版「项目成果」全屏弹窗。
- **Codex / Antigravity 原生执行审计 & 护栏审计**：代码级实证 `program-codex.js`（`codex app-server` JSON-RPC 2.0）与 `program-antigravity.js`（`antigravity --input-format stream-json`）均为独立 CLI 进程调用，零 GUI 操控，客户端 App 关闭时可独立执行；Codex 会话可在 App 中查看系 `ephemeral: false` 落盘 `~/.codex/`，完整保留「打开 Codex 会话」与人工接管；审计 `24` 轮（仅 API 工具循环）/ `256` 次（Run 级防失控）/ `outputTokens`（提升至领域上限 `32768` 并由 `providerOutputCap` 安全钳制）。
- **完善 Project & Workspace 模型与一句话自主执行**：支持随时重命名与可选关联/更换/解除本地目录（持久化 `workspaceDevice` 与 `previousRoots`，跨目录变更完整保留 `project.id`、历史 Run 与原生会话）；`programmable.js` 放行非 Git 关联目录（不再触发 `not a git repository`）；新增 `op: "auto-organize"` 与 `autoLaunch()`（首页「一句话开始」/ 空画布启动按复杂度自动决策单 Agent 或三角色协作并直接进入运行，不停留中间草稿）；同步更新 `design/org-studio/` 原型与 `DESIGN.md`。
- **验收与正式部署**：定向自动化测试 **115/115 通过**（`mas-organization-adapter` + `mas-hybrid` + `mas-planner` + `mas-production-library` + `settings-models-bundle` + `workbench-window` 68/68；`mas-studio` + `mas-api-harness` + `mas-resource-scheduler` 47/47）；隔离真实 Electron（mock keychain + 临时 `HOME`）通过全部核心流程与 5 张截图目检；真实线上厂商调用未擅自触发，已如实列出待验证项。`npm run deploy:mac` 沿用 `Character OS Local Development` 签名部署 `/Applications/Character OS.app`（CDHash `11bc2691d03bf6ac50d58d6a977bbb2d8129a9e9`，designated requirement 不变，4 个 Helper 通过，PID `66838`，`/state` HTTP 200，`model.json` 与 `history.json` SHA-256 完整不变）。

## Phase 11.4.1 · Agent 原生能力继承与去限制化重构

基于 `071fb3a4`，分支 `feature/character-mas-runtime-v1`。详见 [Phase 11.4.1 工程说明](docs/project/mas-runtime-phase-11-4-1.md)。

- **撤除角色级人工限制，统一极简检查器**：正式应用（`member.js`、`library.js`、`studio.js`）与独立原型（`design/org-studio/canvas.js`、`resources.js`）同步删除全部角色权限胶囊（读取/编辑/命令/联网）、整个「高级设置」区域（子代理开关、角色调用次数预算、手动汇报对象）及项目设置中的 `apiCalls` 输入框；角色检查器仅保留 `使用的 AI → 模型 → 推理强度滑条（不支持时隐藏） → 角色名称 → 角色职责 → 可展开 Prompt → 必要操作`。
- **全链路清除强制文件/目录与 6 次调用限制**：彻底移除 `production-library.js`（`card.calls = 6` 注入 `resourceBudget`）、`hybrid-organization.js`（`card.calls`/`units*4` 截断、`apiCalls` 拦截、空 `paths` 调 `handoff.evidence`）、`organization-adapter.js`（`remaining < 0` `PROJECT_BUDGET` 与仅单文件审阅走订阅）、`resource-scheduler.js`（运行期 `modelCalls > policy.apiCalls`）、`assignment.js`（强制 `!task.native.paths.length -> PERMISSION_SCOPE`）、`programmable.js`（临时目录强制 `git rev-parse`）与 `handoff.js` 中的人工限制；历史项目持久化 `apiCalls: 6`、`card.calls: 6`、`files` 与 `allowed` 字段无缝向后兼容；`自动` 模式对所有普通任务均遵循 Subscription First；保留真实订阅额度等待/恢复、全局真实 API 消费保护、原生/系统安全边界、源码隔离写保护及防死循环工程护栏。
- **完整长成果无损持久化（>16,000 字符）**：`src/mas/store.js` 新增 `mas_outputs` 表（`saveOutput` / `readOutput`），`api-harness.js` 与 `programmable.js` 将完整原始输出无损持久化并以 `fullOutputId` 关联，`studio-control.js` `buildRunSummary()` 自动读取完整持久化结果（实测 18,772 字符 100% 无损读取）；同步更新 `design/org-studio/DESIGN.md` 与 `docs/learning/` 对应架构文档。
- **验收与正式部署**：定向自动化测试全部通过（`mas-organization-adapter` + `mas-planner` + `mas-hybrid` + `settings-models-bundle` + `workbench-window` 61/61，`mas-studio` + `mas-api-harness` + `mas-resource-scheduler` 47/47）；隔离真实 Electron（mock keychain + 临时 `HOME`）通过无目录单 Antigravity / 单 Codex / 单 API（9 轮调用 + 18,772 字完整输出）、角色检查器/角色库/原型零权限胶囊与零高级设置、项目设置无调用预算输入框验证，零应用错误（真实厂商线上模型调用待授权额度内实机验证）。`npm run deploy:mac` 沿用 `Character OS Local Development` 签名部署 `/Applications/Character OS.app`（CDHash `2b9e98465570d6802ab4672bdab1d812919adf67`，designated requirement 不变，4 个 Helper 验签通过，PID `8756`，`/state` HTTP 200，`model.json` 与 `history.json` SHA-256 完整不变）。

## Phase 11.4 · 通用组织语义与真实可用性修复

基于 `8afe2319`，分支 `feature/character-mas-runtime-v1`。详见 [Phase 11.4 工程说明](docs/project/mas-runtime-phase-11-4.md)。

- **真实运行失败根因定位与修复**：只读核查用户本机 `studio.sqlite` 失败运行记录，定位并彻底修复 5 类核心故障：（1）单成员 DeepSeek 普通问答（`3158e231`、`b105cb51`，输出 `2,245` / `2,441` 字）因 `domain.js` `publish()` 与 `api-harness.js` `autoPublishResult` 硬编码 `1600` 字上限抛出 `INVALID_TEXT` 并被归类为 `MODEL_ERROR`，现上限提升至 `16000` 并安全截断；（2）18 个预置角色默认 `card.native = "block"` 导致切换 Codex/Antigravity 时触发 `HARD_REQUIREMENT:disableNativeSubagents` 且被 `architecture-window.js` 错误码正则降级为 `INVALID_REQUEST`，现由 `withAI()` 显式切为 `"provider"` 并放行带冒号错误码；（3）`production-library.js`、`hybrid-organization.js`、`studio-control.js`、`programmable.js` 四处将无本地目录任务强绑 `p.root` 导致 `FILE_SCOPE`，现无目录普通任务完全解耦，外部任务使用独立只读临时目录并在 `finally` 清理；（4）`hybrid-organization.js` 与 `studio-control.js` 解除最小 2 成员及强制三层约束，支持单成员、平等协作与任意合法混合 DAG；（5）移除画布模板草稿的 `needsRebuild` 启动锁死，模板加载后可自由增删改成员并直接启动，原内置模板保持不可变。
- **角色编辑性能与无冗余确认直启**：`organization-adapter.js` 改为 Stale-While-Revalidate 非阻塞模型缓存 + 后台 `warmModels()` + `nonBlocking` 限时保护，`studio-control.js` 消除 `snapshot()` 4 倍冗余 profile 读取，`member.js` 增加 `reqGen` 异步防覆盖与防连点锁，`studio.js` `launch()` 自动等待在途提交并落盘未保存草稿与目标，预算内显式绑定首次点击直接启动不再弹重复确认框或报 `VERSION_CONFLICT`。基准测试显示首次打开模型列表从 `606.58ms` 阻塞降至 `0.82ms`，连续 8 次快速切换+原子保存均值 `4.86ms`，无限挂起探测 6s 限时返回不阻塞事件循环（P99 `11.10ms`）。
- **权限重设计、平滑曲线三关系连线与项目成果原型**：所有角色检查器移除「动用 API 额度」胶囊，仅保留 4 项用户能力（`读取文件`、`编辑文件`、`运行命令`、`联网`），显式选 `API` 内部记录资源意图且受真实预算约束，Antigravity `sourceWrite` 保持关闭（plan/sandbox 写拒止不变）；移除角色定义与高级设置中的强制「所属层级」；`viewport.js` + `studio.js` + `studio-control.js` 恢复平滑贝塞尔拖拽曲线、`.node.target` 高亮与 `委派任务 / 横向沟通 / 拥有子代理` 三关系选择、修改、删除及 DAG 环检测/`MANAGED_DENIED`；在 `design/org-studio/results.js` 完成「项目成果与团队汇报」独立原型（`http://127.0.0.1:4195/?demo=results` / `results-single` / `results-failed`，标注演示数据）并在 `studio-control.js` 落地 `snapshot().runSummary` 真实数据契约（单成员直接输出、多成员真实汇总、失败保留部分成果不伪造结论）；同步更新 `design/org-studio/DESIGN.md` 及 `docs/learning/` 对应架构文档。
- **验收与正式部署**：定向自动化测试全部通过（`mas-organization-adapter` + `mas-planner` + `mas-hybrid` + `settings-models-bundle` + `workbench-window` 60/60，`mas-hybrid` + `mas-studio` + `mas-api-harness` 51/51）；隔离真实 Electron（mock keychain + 临时 `HOME`）通过全部核心交互、>2800 字单成员非文件直启完成、模板增删与三关系曲线连线、6 张实机与原型截图核验，零应用错误、零文件选择器弹窗、零付费调用（真实厂商线上模型验收待用户授权额度内实机验证）。`npm run deploy:mac` 沿用 `Character OS Local Development` 签名部署 `/Applications/Character OS.app`（CDHash `d816d9f4574bca2f9e37508e1d53e49652e3a7b1`，designated requirement 不变，4 个 Helper 验签通过，PID `47289`，`/state` HTTP 200，`model.json` 与 `history.json` SHA-256 完整不变）。

## Phase 11.3.6 · 角色配置统一、权限交互简化与真实运行修复

基于 `061ca56c`，分支 `feature/character-mas-runtime-v1`。详见 [Phase 11.3.6 工程说明](docs/project/mas-runtime-phase-11-3-6.md)。

- **真实运行失败根因定位与最小可靠修复**：只读核查真实 `studio.sqlite` 失败记录（含 `2026/12/22 02:41:55` `64fbf6cd` 及后续共 5 次运行），确认预置模板槽位 `calls: 1` 被直接写入 `harness.maxRounds` 与 `allocation.calls`，而 API Harness 默认暴露 `mas_working_memory`，导致首轮工具调用后即触发 `MAX_AGENT_ROUNDS` 并级联 `DEPENDENCY_FAILED`。现已将 API Harness 轮次与模板 `calls: 1` 解耦（默认不少于 4 轮有界推理，项目 `apiCalls` 默认 18 / 上限 64），并在 `api-harness.js` 加入末轮工具守卫（末轮不再附带可选工具，引导模型直接汇总交付）及 `MAX_AGENT_ROUNDS` 检查点有界安全接续（`+2` 轮且解阻未执行的下游任务，保留所有安全边界）；同步修复 `organization-adapter.js` 切换至 Antigravity 时硬编码 `readOnly: true` 触发 `HARD_REQUIREMENT:readOnly`（被降级为 `INVALID_REQUEST`）的问题。
- **模型与推理强度分离、统一 9 步检查器与简化五项权限**：新增 `src/mas/model-effort-catalog.js` 将厂商以模型 ID 后缀编码的思考档位（如 Antigravity `gemini-4-neon-low/medium/high/xhigh`）去重分组为单模型 + 离散横向滑条，提交和执行时精确映射回底层真实 CLI model ID 与 effort；创建、编辑、角色库详情与运行中只读详情统一 9 步核心层级（`AI → 模型 → 离散横向推理强度滑条（不支持时隐藏） → 名称 → 职责 → 可折叠完整 Prompt → 五项权限 → 折叠高级设置 → 创建/保存`）；显式选择 `API` 默认开启 `动用 API 额度`（不改项目预算，可手动关闭）；开启 `读取文件` / `编辑文件` 不再强弹系统文件选择器，修改 `动用 API 额度` 或预算不再弹逐项确认，全部原子提交。
- **三层人类可读诊断与遥测完整数值**：重构 `observer.js` / `organization.js` 诊断弹窗为第 1 层失败条 → 第 2 层确定性人类可读诊断（发生了什么、基于真实运行记录的原因、各成员任务状态、进度保留与真实安全操作）→ 第 3 层默认折叠的技术 JSON/事件；统一遥测中心 `Token 总量`、`请求数`、`Token 构成` 及悬浮提示改为完整千位分隔整数（如 `2,467,055,686`），纵轴刻度保留 `K/M/B` 紧凑格式；同步更新 `design/org-studio/DESIGN.md`。
- **验收与正式部署**：55/55 定向测试通过（`mas-organization-adapter` 10/10、`mas-planner` 13/13、`settings-models-bundle` 6/6、`workbench-window` 2/2、`mas-api-harness` 8/8、`mas-studio` 16/16），真实隔离 Electron（mock keychain + 临时 `HOME`）通过全流程交互、中英深浅及 5 张实机截图核验，零控制台报错、零文件选择器弹窗、零付费调用。`npm run deploy:mac` 沿用 `Character OS Local Development` 部署 `/Applications/Character OS.app`（CDHash `b0de876034d4dea38d205c69757acd5021757577`，designated requirement 不变，4 个 Helper 通过，PID `39903`，`/state` HTTP 200，`model.json` 与 `history.json` SHA-256 完整不变）。

## Phase 11.3.5 · 正式前端迁移与统一遥测中心

基于 `c151adff`，分支 `feature/character-mas-runtime-v1`。完整说明与需 Codex 承接的后端任务清单见 [Phase 11.3.5 工程说明](docs/project/mas-runtime-phase-11-3-5.md)。独立原型 `design/org-studio/` 保留为设计基准，未打入正式包。

- **直接继承原型视觉与交互**：端口移植 `design/org-studio/` 的单一新项目草稿卡（`#newProjSlot` + 条件替换 + 放弃草稿）、AI 节点视觉体系（`Codex / Antigravity / API / 自动·待分配`）、三态角色检查器（创建模式提交前无空节点、编辑模式本地暂存并通过新增 `member-change / batch` 单事务原子提交、运行/回放只读模式展示完整 Prompt 与实际绑定）、AI 切换保留用户权限意图与内联能力/预算提示。
- **自动组队直达画布 & 现代团队通信/回放/失败体验**：未启动草稿自动组队取消规划报告弹窗，经真实 `planner-request` 校验后自动 `planner-accept` 直落画布（保留授权与运行中治理）；右侧抽屉重构为真实 MessageBus「团队通信」与自然语言「运行动态」双视图，原始 JSON 与事件序号收敛至次级诊断弹窗；回放复用画布状态投影与顶部时间轴，运行失败以人类可读原因、受影响成员、进度与安全恢复入口呈现（含 `MAX_AGENT_ROUNDS` 等映射）。
- **统一遥测与额度中心替代旧 Workspace 常规入口**：`src/architecture-studio/telemetry-center.js` + `pages.css` 与 `src/main.js` `telemetryHost` 接入真实订阅额度（不受项目筛选影响）、多粒度时间范围（`5m/1h/6h/1d/7d/30d`）、分时段/累计趋势、实时/均速生成速率、互斥 Token 构成与缓存命中率、活跃 Agent 与外部客户端只读会话，未知项统一显示「未知」不造零值；移除 Dock 与启动设置指向旧 Workspace 的常规入口，完整保留底层采集与兼容服务。
- **验收与正式部署**：44/44 定向测试通过（含 `batch` 原子更新回滚及正式源码零 mock keychain 守卫），隔离真实 Electron（mock keychain + 临时 `HOME`）通过中英深浅全流程交互与截图对照验收，零控制台报错，零付费模型调用。`npm run deploy:mac` 沿用 `Character OS Local Development` 安装并启动 `/Applications/Character OS.app`（CDHash `5cfd10c70a674eeae6acdfc01847b5da197d2093`，designated requirement 不变，4 个 Helper 验签通过，PID `99706`，`/state` HTTP 200，用户数据完整保留）。

## Phase 11.3.4 · 单草稿、执行绑定与模型账户

基于 `cb4a1bc4`。最新项目语义及验收见 [Phase 11.3.4 工程说明](docs/project/mas-runtime-phase-11-3-4.md)，取代下文的模板即进入历史与固定草稿不可编辑规则。

- 新项目入口恢复唯一草稿。历史项目沿用原分类。真正受理启动时才转正，启动回执与调度写入共用事务。无论运行失败还是等待资源均保留正式项目。放弃草稿、归档、删除分开处理，本地目录与共享资源保留。
- 角色库不再选择层级。项目内可拖动换层，模板草稿可增删、复制和调整关系。成员集合改变后原生产契约失效，需核对分工、另存模板并重新载入。自动绑定只在符合限制的单文件审阅中优先选订阅，其他任务按授权和预算判断 API 是否可用。
- 同一账户的多个模型使用 `credentialRef`，沿用现有模型 ID 与安全存储。旧账户未合并或重加密。64 个定向测试和受控 Electron 验收通过，包含受理失败回滚、跨重启幂等、自动组队、六成员执行、项目隔离及共享凭据。没有真实厂商模型调用。
- `npm run deploy:mac` 以 Character OS Local Development 签名安装并启动 `/Applications/Character OS.app`，CDHash `abcdd26500e62d811829043f0125728c0d1ba2f1`。主包与四个 Helper 验签通过，`/state` HTTP 200。签名要求、项目版本记录、模型与历史文件摘要不变，14 个改动文件与安装包一致，正式脚本不含测试钥匙串开关。

## Phase 11.3.3 · 角色库与项目成员

基于 `6f71fa96`。详见 [角色库交互、权限与验收](docs/project/mas-runtime-phase-11-3-3.md)。修复角色卡片误建项目或直接加人的问题。点击只打开独立草稿，保存写入个人库，明确加入才新增当前项目成员。底部快速添加、点击已有节点和从角色详情加入共用成员检查器，团队模板仍直接建项。没有删除用户误建的项目。

- 12 个定向测试和两次隔离 Electron 启动通过。真实鼠标事件与 IPC 快照验证跨项目隔离、取消授权、复制、受限状态及冷启动恢复。没有调用真实模型。
- `npm run deploy:mac` 已沿用 Character OS Local Development 安装并启动 `/Applications/Character OS.app`。CDHash `212268950b2b14127b2e689be44d4d634388a9a5`。主包和四个 Helper 验签通过，`/state` HTTP 200。签名要求、Studio 全部版本记录、模型及历史文件摘要不变。8 个改动源码与安装包一致，684 个正式脚本未发现测试钥匙串开关。

## Phase 11.3.2 · 以 Claude 原型确定默认操作

从 `f8e62f07` 继续开发。见 [迁移、能力边界及验收](docs/project/mas-runtime-phase-11-3-2.md)。旧版 11.3.1 的工具面板、模板详情和成员修订表单已退出默认流程。

- `src/architecture-studio/member.js` 与 `library.js` 承接原型成员检查器、角色卡片与模板拾取。角色编辑按字段保存，团队卡片直接创建独立草稿并聚焦目标。统一设置中心 A 和既有真实服务保留。
- `src/mas/organization-adapter.js` 复用 Studio 版本、任务图、能力与调度校验。五个胶囊仅表达实际授权。模板无法提供的硬限制不降级，订阅优先仅覆盖符合要求的任务。执行前仍需授权。
- 修复 AppKit 空间切换时普通窗口被误释放，以及不支持的权限触发空 toast 和错误脏状态。94 个定向测试通过，隔离 Electron 验证原生 Space 往返、桌面伙伴、重启、浮层零位移、六成员受控交付和定向指导。
- `npm run deploy:mac` 沿用 Character OS Local Development 签名安装至 `/Applications/Character OS.app`（CDHash `43799e4d50a63dc29e52e158e0e5a2a29867fc83`，PID `56522`，`/state` HTTP 200）。四个 Helper 与主包验证通过，designated requirement、模型与历史文件摘要不变，改动文件与 `app.asar` 逐字节一致，正式包无 mock keychain 开关与原型泄露。收尾复核补修画布另存团队模板时未同步 `title` 及同名版本匹配，以及成员选择器/运行态检查器/帮助文案的三层命名统一与自由拓扑隐藏层级。未运行付费模型，未合并 `main`。

## Phase 11.3.1 · Organization Studio 完整前端迁移与视觉验收纠偏

基于 `b0921e99`（回滚基线保持 `8742845d`），分支 `feature/character-mas-runtime-v1`。见 [Phase 11.3.1 迁移与验收说明](docs/project/mas-runtime-phase-11-3-1.md)。

- **全面对齐 Claude 原型视觉与交互（无模拟数据）**：修复 `#projectSearch` 双重蓝框、按钮/关闭图标直角聚焦框及工具列表严重重叠问题；项目菜单恢复 6 项简洁结构（行内改名、项目设置、保存为团队模板、版本与回放、更多操作、归档项目）；项目设置主页对齐原型并按用途分标签承接高级配置；角色库与团队模板全面迁移为右侧浮动双列卡片（真实动态 SVG 拓扑预览 + 角色/模板详情浮层）；画布成员检查器重构为单栏原型结构，明确区分项目成员实例与全局角色定义，支持行内修改差异预览保存与真实能力边界；AI 连接浮层恢复卡片式并按真实维度呈现运行/观测/额度/按任务授权状态。
- **统一设置中心（方案 A）与工具/MCP 重构**：新增画布中央毛玻璃统一设置浮层（`src/architecture-studio/settings-center.js` + `tools-catalog.js`），通过 `architecture-window.js` 与 `main.js` 安全桥接真实通用设置、API 模型配置、智能体连接、工具与 MCP、个人记忆、桌面伙伴、设备与网络、数据管理与关于。工具与 MCP 按内置工具/MCP 服务/技能/厂商能力 4 类卡片展示准确中英文说明，彻底解决重叠并分离全局工具、项目权限上限与角色权限。`settingsHost.bundle()` 经由 `src/settings-models-bundle.js` 调用 `chatService.coreModels()` + `chatService.activeProfile()` 读取已配置模型（不渲染聊天历史、不在读阶段触碰 macOS Keychain，写入/解密仍严格走 `requireSecureStorage()`）；`localConnections` 按需探活避免 macOS AX Worker 退出竞态。
- **隔离 Electron 测试钥匙串安全隔离补丁**：新增仅限测试使用的 `test/helpers/electron-mock-keychain.js`（`--use-mock-keychain`），全量接入 `scripts/verify-{product,workbench,planner}-electron.cjs`、`scripts/export-agent-icons.js`、`test/dev/chat-studio/model-capabilities.cjs` 与全部 15 个 `test/*-electron.test.js` 子进程测试入口，彻底杜绝空临时 `HOME` 下 `safeStorage` 触发 macOS `-25307` / `SecurityAgent`「找不到钥匙串」系统弹窗或触碰真实用户钥匙串；该约束已写入 `AGENTS.md` 与 `docs/project/macos-stability.md`，并由 `test/settings-models-bundle.test.js` 静态校验正式源码目录零泄露。
- **视觉、真实交互与工程验收**：`node --test --test-concurrency=2 test/settings-models-bundle.test.js test/chat-studio.test.js test/mas-studio.test.js test/workbench-window.test.js` 31/31 通过（含真实结构非空聊天历史回归、正式目录零 mock keychain 守卫与空临时 `HOME` 真实 Electron `safeStorage` 闭环）；隔离 Electron 全部通过 `verify-planner-electron.cjs`（默认 / `--library` / `--observer` / `--evolution`）、`verify-workbench-electron.cjs` 与 `verify-product-electron.cjs`（`VERIFY_ORGANIZATION=seed` + `restore`，17s 完成，所有浮层含统一设置中心开关前后画布世界坐标 0 CSS px 偏移，macOS Unified Log 证实零 `SecurityAgent` / 零 `-25307`）；隔离 Electron 实拍 20+ 张中英深浅截图逐一视觉核对，零控制台错误、零付费模型/额度调用。
- **正式 Mac App 部署**：`npm run deploy:mac` 沿用 `Character OS Local Development` 签名部署至 `/Applications/Character OS.app`（designated requirement 不变、CDHash `7c290525cebcf8053a8ac03da986a4d693237bf6`、4 个 Helper 通过、运行 PID `67096`、`/state` HTTP 200）；`src/main.js`、`src/settings-models-bundle.js` 与 `app.asar` 逐字节一致，未打包独立原型或任何测试 mock keychain helper；`chat/model.json` 与 `chat/history.json` SHA-256 部署前后完全一致。未合并 `main`，未改动独立原型或远端基础设施，等待用户实机体验。

## Phase 11.3 · Organization Studio 正式前端主链路

回滚基线为 `8742845d`，保留原 `architecture` 宿主标识、SQLite、聊天与设置路径。[迁移说明和复验命令](docs/project/mas-runtime-phase-11-3.md)。正式主窗口已采用全窗口画布、左项目浮层、右 Dock、分层与自由拓扑。`src/architecture-studio/organization.js` 接入原控制器、规划器、模板库、观测与版本治理。项目归档只写版本化列表元数据。修复手动拖动后检查器重置相机及正常退出标记晚于异步清理的问题。

- `node --test --test-concurrency=2 test/mas-*.test.js test/workbench-window.test.js test/chat-studio.test.js` 通过 270 项。默认高并发有一次受控软件工厂本地请求报 NETWORK_ERROR。隔离 Electron 验证四种 Planner 脚本模式、工作窗口与生产主进程两次冷启动，涵盖角色关系、指导、审批、交接、回放、六条工厂任务回执和各服务入口。1360 × 828 浅色中文及 960 × 640 深色英文下，面板切换前后节点、泳道、目标和工具栏最大偏差 0 CSS px，连线与相机一致。缩放平移、自由拖动后也通过。
- 使用 Character OS Local Development 本地签名部署，指定要求不变，4 个 Helper 验证通过，`/state` HTTP 200。安装包 18 个改动源码和样式与工作区一致，未打入独立原型。安装版窗口恢复已有项目和角色，`chat/model.json`、`chat/history.json` 安装前后 SHA-256 一致。
- 个人 Agent、遥测、设置与部分高级对话框仍沿用原生业务页面。设备入口进入通用设置。成员对话仅提供实际支持的定向指导与工作记录。验证采用受控响应，未调用真实付费模型，未验证厂商授权、实时干预及实际计费。未改动独立原型或 Logo，未合并 main 或部署远端。

## Phase 11.2 · Studio 配置、观测与人工控制

基于 619cc2c6。[Studio 操作与边界](docs/project/mas-runtime-phase-11-2.md)。手动画布新增复制角色、任务及独立关系编辑、角色合同、项目版本差异与模板基线。角色检查器按实际实例和任务关联会话、调用、权限、资源、交接及交付物。通信与回放共用运行事件，按角色、任务、事件、消息及 Live 版本过滤。历史控制只读，检查器存档与回放游标分开。

- 混合组织尚未派发的 API 任务支持定向人工指导，暂停及重启后保留，接管者不继承。实时指导及中断仍受精确 Codex 通道限制。工具审批核验实例、任务和调用。项目级 MCP 入口限受信任的独立 stdio 程序，启动无沙箱，需明确确认、注册、授权和逐次审批。重启不自动启动。
- 74 项定向测试通过。补充核对重复审批与错误实例、指导恢复。隔离 Electron 通过 observer、evolution、library 三组，覆盖实际节点鼠标点击、受控执行、架构审批与拒绝、两版回放、模板基线和六条软件工厂回执。MCP 使用本地受控子进程。未调用真实模型或新增 AI Credits，未实测厂商控制与账单。Learning 引用无变动。
- 原 Character OS Local Development 身份签名部署，指定要求不变，4 个 Helper 通过，/state HTTP 200，16 个改动源码与安装包一致，模型配置哈希未变。未启动 Phase 11.3。

## Phase 11.1 · 生产角色库与组织模板

基于 085c4c8b。[使用与边界](docs/project/mas-runtime-phase-11-1.md)。正式 Studio 角色库提供 18 个可复制职责，模板与实验提供 Single Agent、Supervisor、Society、Software Factory、Research Lab、Simulation。支持搜索筛选、版本、项目覆盖、从画布保存、可移植导入导出。预置图默认固定，规划器按授权读取摘要和引用指定版本。角色实例及运行记录沿用现有项目隔离机制。备用仅限符合条件的 API 任务，切换与付费须另行授权。

- 54 项定向测试通过。六套图经过真实 Hybrid Runtime 与受控模型响应。软件工厂与研究实验室验证并行、证据传递及汇总。另验证受控耗尽、唤醒、指定任务接管、锁定和版本隔离。
- 隔离 Electron 经正式 Studio 和 IPC 复制角色、添加到手动画布、复制并应用软件工厂。设计期间零调用，启动后收到六条受控任务回执。未调用真实模型、订阅或付费 API，未消耗额外 AI Credits。模板不自动获得文件写入或联网授权，未做真实生产交付。模拟仅为有限轮次任务图。
- Character OS Local Development 原身份完成部署，签名指定要求不变，4 个 Helper 验证通过，/state HTTP 200，12 个正式包源码文件与工作区一致，模型配置哈希未变。未改变 Learning 既有源码路径，未启动 Phase 11.2。

## Phase 10.3 · 运行期演化与治理

基于 2758bcc3，Phase 10 收尾。见[生效边界与验证](docs/project/mas-runtime-phase-10-3.md)。计划画布底栏设置「演化策略」，默认关闭。混合运行的 Live 底栏查看请求、差异、审批、拒绝、暂停、回退和历史回放。修改只在当前运行生效。新增角色仅限已批准模型绑定上的只读单回合 API 复核，不授予工具或文件访问。未启动任务支持追加职责、依赖和安全逆向变更。已开展工作的所有权迁移仍须通过原有分支交接检查，不能强制替换未知会话或撤销外部副作用。

- 真实 Codex 订阅 gpt-6-luna / low 仅作一次局部规划，7,915 Token。新增复核提案批准后，原 Hybrid 运行用受控任务响应完成三项任务。Antigravity Gemini 额度耗尽，未调用推理。无新增付费 API 或额外 AI Credits。
- 71 项定向测试通过。SQLite 迁移事务中截取数据库，重启恢复待审原图，批准后仅生效一次。隔离正式 Electron 验证策略配置、编辑、审批、拒绝和回放。学习地图及第五、第六章已更新。
- 已按 Character OS Local Development 原签名部署，指定要求不变，4 个 Helper 验证通过，/state HTTP 200。正式 app.asar 中 13 个变更源码文件逐字节一致，模型配置哈希不变。未启动 Phase 11。

## Phase 10.2 · 目标驱动自适应规划

2026-12-19，基于 b99d728b。见[规划合同与验收边界](docs/project/mas-runtime-phase-10-2.md)。Studio 顶栏模式按钮打开规划器。v2 单次提案给出任务分析、角色和资源、依赖分组、复核、验收与失败策略，允许单角色。按授权提供角色库与模板摘要。锁定冲突单独呈现，质量警告与硬错误分开。默认单次提交，有限修正和未发送订阅等待需主动选择。接受保存版本，运行另行确认。

- 真实隔离 Electron 使用 Codex 订阅 gpt-6-luna / low 规划简单 Bug 建议，1 次、8,998 Token，生成 L1 单角色单任务。编辑后确认，生产运行历史为 0。Antigravity 仅发现资源，Gemini 池已耗尽，未调用推理。无付费 API 或额外 AI Credits。
- mas-planner、mas-studio、mas-hybrid、mas-resource-scheduler 共 62 项定向测试通过。受控模型验证软件与非软件设计、模板锁、重启唤醒和三角色 Hybrid 实际任务执行。正式窗口隔离受控验收通过。
- 原 Character OS Local Development 签名部署，指定要求未变，4 个 Helper 验证通过，本地 /state HTTP 200，app.asar 中 8 个变更源码文件与工作区一致，模型配置哈希不变。
- 交付覆盖按声明标签校验，语义质量需人工审核。实际讨论与返工仍需另行启动，外部复核需逐文件授权。未开展运行期拓扑变更或版本迁移。Learning 引用未变。

## Phase 10.1 · 统一架构设计与可配置 Planner

2026-12-19，基于 f435a2f9。见[设计协议与使用边界](docs/project/mas-runtime-phase-10-1.md)。新建项目或点击画布顶栏模式进入。手动和固定模板无需模型，局部辅助和模板适配显式授权。自动提案经确定性校验、差异审核和确认后保存。Hybrid 绑定固定版本，独立确认运行。设计请求和回执复用 SQLite，重启不会自动重发已提交请求。

- 真实隔离 Electron 画布使用 Codex 订阅 gpt-6-luna / low，1 次提交，回报 8069 Token。生成三层三角色，编辑后接受，项目运行历史 0。初次集成发现提交前取消信号错位，已修复。未调用付费 API 或额外 AI Credits。
- 74 项定向 Node 测试通过（mas-planner、mas-studio、mas-programmable、mas-resource-scheduler、mas-hybrid）。受控 API Harness 验证工具续接和保存后 Hybrid 执行。隔离正式 Electron 也已用受控响应验证三种入口。
- 正式 Mac App 已使用 Character OS Local Development 签名部署，指定要求不变，4 个 Helper 通过验证。/state 返回 HTTP 200，app.asar 对应 13 个源码文件一致，模型配置哈希未改变。
- 订阅 Token 依赖厂商回报，成本为 MAS 单位。原生桌面规划不可用。Antigravity 仅接入现有受限 CLI，未实测规划。外部复核保留原文件授权要求。未改 Learning 路径或启动 10.2。

## Phase 9.7.1 · 窗口生命周期

2026-12-18，基于 576eacb8。关闭工作台或独立窗口只隐藏目标并保留页面及分离关系，明确收回时才迁移视图。Workspace 取消关闭即合并的回调。全屏关闭等待 AppKit 离开全屏后隐藏，普通退出全屏保留窗口。隐藏期间临时排除同工作台的其他窗口作为焦点接收者，随后恢复。Dock 重新激活仅在无可见窗口且工作台被主动关闭后恢复当前模块，不重选启动页。退出应用仍走原退出路径。

- 隔离 macOS 正式主进程验收通过。VERIFY_WINDOW_LIFECYCLE=1 配合 scripts/verify-product-electron.cjs 的临时 HOME，使用 NSWindow performClose 验证全屏主窗、独立窗、显式重开和收回，五个模块保留原页面，关闭后 /state 仍为 HTTP 200。未派发模型任务。
- 实测关闭独立窗时全屏主窗没有获取焦点。该次两窗均在活动 Space，未验证所有跨桌面组合。系统可在全屏切换期间发送 hide/show，最终以窗口实际可见性和焦点为准。
- 定向 Node 用例 84/87。Dashboard 的旧显式 focus 次数断言与两项额度标题断言在 576eacb8 上同样失败，本轮未修改其预期。

## Phase 9.7 · Architecture Studio 正式前端

2026-12-17，基于 3e3e2bb1，分支 feature/character-mas-runtime-v1。见[前端边界、验收和截图](docs/project/architecture-first-frontend.md)。

- 默认进入画布，空项目提供创建入口。主窗口左侧使用原型的 52 px 图标栏，独立原生标题栏负责拖动，业务视图不再被透明层覆盖。复用原型样式、图标和词典，画布几何与交互在 src/architecture-studio/viewport.js，正式数据及操作在 studio.js。
- 运行图、角色、消息与回放使用原版本快照。受控组织完成定向通信和依赖执行，历史只读。自由布局是视图状态，自动规划与自动对照实验未接入。不改变 MAS、模型服务、权限、存储、桌面伙伴动画或角色历史。Learning 涉及的路径与调用链未变化。
- 18 项定向用例通过。隔离 Electron 主进程验证启动、项目恢复及伙伴两次启停。工作台验证弹出收回、主题语言、受控执行及恢复。另有 42 次 AppKit 原生鼠标点击通过，覆盖 960 × 675 窗口。截图为正式渲染器在隔离项目中的输出。未调用付费 API 或额外 AI Credits。
- 正式 Mac arm64 已用 Character OS Local Development 部署。指定要求未变，4 个 Helper 通过校验，/state HTTP 200，安装包 15 个关键文件与源码一致，模型配置 SHA-256 未变。无 Phase 10、远端基础设施或移动端变更。

## Phase 9.6 · 产品独立化与架构优先

2026-12-17，基于 7fe3dc66，分支 feature/character-mas-runtime-v1。先读[产品边界](docs/project/product-independence.md)、[资源授权](RESOURCE-NOTICES.md)与[路线](docs/project/character-os-roadmap.md)。上一阶段的 MAS、交接与软件生产证据保留。没有启动 Phase 10。

- 启动工作台默认打开 Architecture，已有项目恢复画布。设置 → 通用可切换启动页及可选桌宠。桌宠窗口按需挂载，进程拥有运行、监控、恢复、权限入口与网络。仍共享主进程和主题状态。保留既有数据路径与兼容 ID。
- 正式包使用原创 Orbit、程序化图标及合成提示音。保留上游 AGPL 与署名。未获明确授权的旧角色资源不打包，公开 Fork 仍含历史素材。未来发行前复核源码归档、素材权利及网络用户源码获取途径。GitHub 介绍、主页与 Topics 已指向 Character OS，默认分支仍为 main。未发布安装包。
- 361 项定向用例通过。两组隔离 Electron 验证真实主进程及工作台，通知、测试组织为受控输入。未新增模型调用。正式 macOS arm64 已按 Character OS Local Development 签名部署，指定要求未变，/state 为 HTTP 200，模型配置摘要一致。ASAR 已核对关键文件、图标与声明。未用真实执行中任务或远端设备做切换试验。

## Phase 9.5.2 · 真实混合组织软件生产验收与 Phase 9 封版

2026-12-17，基于 `5401dcca`，分支 `feature/character-mas-runtime-v1`。见[架构与 Phase 9 封版总结](docs/project/mas-runtime-phase-9-5-2.md)、[脱敏真实运行 Trace](docs/project/mas-phase-9-5-2/trace.json)、[交付软件 TaskDesk](docs/project/mas-phase-9-5-2/final/app.mjs)、[离线验收脚本](scripts/verify-hybrid-production.cjs)、[定向用例](test/mas-hybrid-production.test.js)及更新后的[源码学习地图](docs/learning/README.md)。

- 最小运行时桥接：在 `src/mas/hybrid-organization.js`、`source-workspace.js`、`source-acceptance.js`、`capability-registry.js`、`assignment.js`、`handoff.js`、`runtime.js`、`studio-control.js` 与 `resource-scheduler.js` 补齐混合组织多文件工程写入（`kind: "source"`）、只读确定性验证工具 `source_verify`、零模型调用纯工具分支（`kind: "tool"`）、跨 Provider 源码交接（完成后释放旧会话以便返工申请全新隔离会话）以及仅凭 SQLite 已提交 `source_verify(passed=false)` 客观回执触发的有界自主返工与复验，未重开 Phase 9.4。
- 真实软件生产闭环（单次正式 Runtime 运行 `runHash: 1c89105abc100f0f`，总耗时 ~2 分 40 秒）：三层七角色在独立 Git 项目生产本地任务管理器 **TaskDesk**。**真实 Antigravity 低档订阅（`gemini-4-neon-low`，1 回合）**完成 Stage 1（3 模块，4/4 通过）；在安全回合边界注入 `POOL-INJ-1`（`POOL_EMPTY`，零真实额度耗尽），无依赖同级 `Spec & Baseline Verifier` 独立完成基线校验不阻塞；Runtime 自动打包 `character-os.handoff.v1`（`packetSha256: a52ddd98...`）交接给**真实 Codex 低档订阅（`gpt-6.3-astra`，第 1 回合）**完成 Stage 2（5 模块，含明确记录的故障注入 `DEFECT-INJ-1`）；只读 `Independent Quality Auditor`（受控本地回环 HTTP 模型服务 + `source_verify`）客观捕获 Case 6 失败并自主派发 `Rework #1` 与 `Re-Verify #1`；**真实 Codex（第 2 回合，全新隔离会话）**仅修 `src/query.mjs` 通过全部 9/9；确定性 `Independent Test Verifier`（零 LLM）复验 9/9 后由 L1 `Overall Coordinator` 收口交付。零付费外部 API 调用、零额外 AI Credits。
- 确定性验收、UI 一致性与离线复验：16 组未见独立输入全部通过；可运行软件 `app.mjs` 通过 CLI 持久化（3 条任务）及本地 HTTP UI + XSS 转义检查；`node scripts/verify-hybrid-production.cjs --replay` 离线复验通过；全量 `node --test test/mas-*.test.js` **224/224** 全部通过（含新增 3 项）；隔离 Electron（`CHARACTER_HYBRID_PROOF=... ./node_modules/.bin/electron scripts/verify-workbench-electron.cjs`）加载真实运行完成的 `studio.sqlite`，验证正式 Architecture Live 与 Workspace 资源面板展示一致且零报错。
- Learning 教材维护：更新 [docs/learning/README.md](docs/learning/README.md) 源码阅读地图至 14 项，新增 [第二章（资源调度、SQLite 持久执行与副作用治理）](docs/learning/02-resource-scheduler-and-durable-execution.md)、[第三章（跨执行者交接包与工程工作区保护）](docs/learning/03-handoff-and-workspace-protection.md) 与 [第四章（混合组织调度、任务依赖与权限治理）](docs/learning/04-hybrid-organization-governance.md)，核对第一章无漂移。
- 正式 Mac App 部署：`npm run deploy:mac` 沿用原有 `Character OS Local Development` 证书部署至 `/Applications/Character OS.app`，designated requirement 不变，CDHash `304e9d313b6c8a30b83ab955f2f3b308104fefd3`，4 个 Helper 验签通过，安装包内 9 个变更源码文件逐字节一致，运行 PID `67242`，`http://127.0.0.1:23333/state` 返回 HTTP 200，`model.json`（`a50db0b4...`）与 `history.json`（`a5c5747e...`）摘要部署前后完全不变。
- **Phase 9 正式封版**。通用多语言工程合同、桌面 Native Driver 工程写接管、强制外部进程工作区锁、自适应组织生成（Phase 10）、全真实付费模型闭环与 ChatGPT 官方 OAuth 订阅推理维持未上线边界，列入后续清单。尚未启动 Phase 10，未合并 `main`，未触碰 VPS / DNS / 移动端部署。

## Phase 9.5.1 · 混合组织运行与治理

2026-12-17，基于 `9c3c289a`，分支 `feature/character-mas-runtime-v1`。见[架构和操作说明](docs/project/mas-runtime-phase-9-5-1.md)、[受控 Trace](docs/project/mas-phase-9-5-1.trace.json)和[定向用例](test/mas-hybrid.test.js)。

- 在 Architecture 手动或模板项目中选择角色 → 运行混合组织。上级和依赖单独配置。Studio 通过原 MAS Runtime 调度三种 Driver，维护任务图、消息、实际所有者、共享额度、工作区占用和累计预算。Workspace 额度面板同步显示分支。配置变更不得把新权限带入旧任务。
- 候补必须在项目接替策略和本次计划中明确指定。权限兼容的叶任务可在安全派发前或流式输出前明确拒绝后换人一次，保留已确认只读结果。外部执行未知及未确认副作用继续隔离。用户暂停优先于资源唤醒。
- 140 项定向测试通过，含 17 项新增组织测试。隔离 Electron 通过正式界面运行两个有依赖的受控角色并核对 Workspace。真实 SQLite 快照、Git 临时项目、回环 HTTP 和正式渲染器参与验证，模型及厂商执行结果均为受控输入。本轮无付费 API、真实订阅回合或额外 AI Credits。
- 正式 Mac App 已按原本地身份签名部署，签名要求未变，4 个 Helper 验签通过，部署时 12 个变更源码逐字节核对通过，提交前仅清理了 hybrid-organization.js 文件末尾的一个空行，服务 HTTP 200，模型配置摘要未变。
- Phase 9.4 在 `9c3c289a` 封版。普通源码工程、解除固定文件数量限制、通用构建测试合同、桌面 Native 工程接管列入后续清单。混合组织当前使用用户确认的计划，外部角色做受限文件复核。任务回执不代表交付物客观通过。尚未启动 9.5.2 或 10。

## Phase 9.4 · 多文件源码工程接续

2026-12-16，基于 `213554c6`，分支 `feature/character-mas-runtime-v1`。见[架构、使用和边界](docs/project/mas-runtime-phase-9-4.md#多文件源码接续)、[真实 Trace](docs/project/mas-phase-9-4-source/trace.json)、[交付工程](docs/project/mas-phase-9-4-source/final/src/main.mjs)。

- Architecture 给两个可编程角色授权相同的模块路径，启用接替顺序并按运行授权。每棒新建会话和独立工作副本，使用供应商原生编程工具改文件。宿主执行固定模块构建、测试、受控发布和落盘复验。SQL 提案模式保留。Architecture 和 Workspace 展示执行者、交接摘要、文件变化及验证结果。
- 正式 Runtime 在隔离 Git 库内自动接续。Antigravity 初版通过 3 例，Codex 在继承的版本上完成修改、新建、重命名和删除。最终通过含回归的 7 例和额外 20 组输入。预置未提交笔记与验收文件不变。各用一次低档订阅，付费 API 零调用，额外积分关闭。Codex 先有一条命令退出 127，随后成功。离线复验用 `node scripts/verify-source-handoff.cjs --replay`。
- 146 项定向测试通过，随后新增中断叠加撤权用例，连同三处恢复测试共 4 项通过。隔离 Electron 加载已完成的真实记录副本，验证工作台、语言、授权和变更展示。正式 Mac App 原身份签名部署，4 个 Helper 验签通过，安装包 15 个变更源码文件一致，模型配置摘要不变，HTTP 200。
- 限可信本地项目，最多 8 个 `src/` 直属 ES 模块，固定 Node 构建与测试合同。Gemini CLI 不保证完整隔离。不能约束任意外部写入者或运行任意仓库脚本。未开启 Phase 9.5。

## Phase 9.4 · 工程写入接续

2026-12-16，基于 `93f32be8`，分支 `feature/character-mas-runtime-v1`。见[操作与限制](docs/project/mas-runtime-phase-9-4.md#两阶段工程写入)、[真实回执](docs/project/mas-phase-9-4-write/trace.json)和[交付 SQL](docs/project/mas-phase-9-4-write/revenue.sql)。

- Architecture 中两个可编程角色授权同一 SQL 路径，设置接替顺序，按运行明确授权两次替换。宿主比对 Git 基线、测试清单和文件摘要，写前验证、写后回读。初版通过才自动申请交接，续改通过全部回归才发布最终证据。工作台可查看两次写入及验收记录。
- 隔离项目中 Antigravity 和 Codex 两个全新后台会话各用一轮订阅。前者完成客户销售额聚合，后者从实际初版继续处理退款、作废与负数。真实宿主写入 2 次，初版通过 3 例，最终 7 例含原有回归，另有 16 组独立输入通过。没有付费 API 或额外积分。离线复核用 `node scripts/verify-write-handoff.cjs --replay`。
- 113 项定向测试通过，含 21 项新增受控用例。四个中断点恢复没有重复派发。隔离 Electron 验证授权默认关闭。正式 Mac App 已用原本地证书签名部署，4 个 Helper 通过验签，安装包 11 个变更源码与工作区一致，服务 HTTP 200，模型配置摘要未变。
- 仅开放单文件、单表 SQLite SELECT。模型提交提案，宿主落盘。外部进程不受本地租约强制约束，Gemini CLI 无强制只读保证。后续扩大写入类型前先提供对应的独立验收与冲突恢复测试。未开启 Phase 9.5。

## Phase 9.4 · 跨执行者交接

2026-12-16，从 `838193f4` 接续，分支 `feature/character-mas-runtime-v1`。见[交接协议与验收](docs/project/mas-runtime-phase-9-4.md)、[真实回执](docs/project/mas-phase-9-4.trace.json)和[源码学习地图](docs/learning/README.md)。

- Architecture → 资源调度配置接替顺序和独立复核，默认关闭自动交接。单角色运行可在底栏申请、撤回、等待原执行者及查看交接包。沿用原运行、授权、预算和验收条件，接收前重新核验文件，未知外部结果保持占用。
- 两个全新可编程会话各一轮后台订阅。Gemini CLI 回执重复 JSON 导致初次解析失败，修复后从原证据自动交给 Codex 复核，无重复派发。确定性验算为 1,745 分。无付费 API 和额外积分。
- 26 项新增受控测试，定向回归共 120 项，隔离 Electron 交接控件验收通过。正式 Mac App 已按原身份签名部署，4 个 Helper、18 个源码文件、配置摘要及 HTTP 200 已核实。
- 跨驱动和额度故障属于受控验收。只读任务默认排除无法提供强制保证的 Gemini CLI。原生 Antigravity 前台接管、通用外部写任务和多分支迁移未开放。未开启 Phase 9.5。

## Phase 9.3 · 持久执行与原会话接续

2026-12-16，从 `c5d00740` 接续，分支 `feature/character-mas-runtime-v1`。详见 [原任务暂停与接续](docs/project/mas-runtime-phase-9-3.md)。

- Architecture 运行底栏管理项目暂停、继续、取消与回执核对，检查器支持 API 角色和任务分支控制。Workspace → 额度 → 资源调度查看最近检查点、会话、外部真实状态和唤醒条件。
- 复用 MAS SQLite、API Harness 和 Phase 9.2 调度器。停止请求不释放未确认的外部占用。用户暂停压过自动唤醒，取消后不自启。仅明确额度等待可自动恢复原任务，网络及崩溃后的 API 继续需确认。无副作用回执时先核对，禁止盲重发。
- 真实 Codex 订阅在独立项目完成原线程中断、重开数据库、预检失败后安全重试及增量接续。新回合正确返回 `BIRCH 87`。含初次调试共三次低档订阅派发。68 项定向测试与隔离 Electron 验收通过。额度耗尽、未知回执及外部活跃重连使用受控注入。未新增付费 API 调用。
- 正式 Mac App 已沿用原签名部署。主程序及四个 Helper 校验通过，12 个运行文件与工作区一致，模型配置摘要未变，历史文件存在，服务 HTTP 200。未开启 Phase 9.4。

## Phase 9.2 · 额度感知与资源调度

2026-12-16，从 `a3782004` 接续，分支 `feature/character-mas-runtime-v1`。详见 [调度架构与验收](docs/project/mas-runtime-phase-9-2.md)。

- Architecture 项目工具栏「资源调度」管理优先绑定、替代授权、自动切换、优先等待、付费许可、调用预算和并发。Workspace → 额度 → 资源调度查看占用、选择依据、等待和恢复时间。默认不自动切换。普通聊天不参与改派。
- `src/mas/resource-scheduler.js` 接入 Studio 的 API Harness 和 Codex 只读审查，复用既有额度快照、能力目录和运行账本。Antigravity 分池可见，不绕过只读和人工指导限制。SQLite 只自动唤醒未派发的等待项。预检或明确流前拒绝可在原授权和预算内重试一次。已提交但无回执的任务只核对和建议，不重发。
- 71 项定向测试和隔离 Electron 界面验收通过。真实缓存只读核对，故障切换及恢复由受控注入验证。未耗尽订阅、未新增付费调用，未开发跨 Agent 接续。
- `npm run deploy:mac` 已更新正式 App。原 Character OS Local Development 签名身份保持，主程序与四个 Helper 校验通过，19 个运行文件逐字节一致，模型配置摘要未变，历史文件存在，回环服务 HTTP 200。

## Phase 9.1 · 统一主工作台

2026-12-16，从 `96073fd1` 接续，分支 `feature/character-mas-runtime-v1`。本次只交付桌面工作台。Phase 8 的软件工厂、权限和中英双语原则继续有效。

- 桌宠右键菜单、Mac Dock 或悬浮栏打开工作台、聊天或架构。桌宠轻量聊天保留。命令行入口为 `--open-workbench`、`--open-chat-studio` 和 `--open-architecture`。聊天、工作区、架构、记忆、设置平级，点击左栏切换。使用左下角弹出按钮、右键或 Option / Shift 点击模块可并排打开。关闭独立窗口或点击收回即归位。已弹出的模块通过直接快捷入口聚焦原窗口。
- `src/main.js` 组装 `src/workbench-window.js` 和 `src/shell/`。BaseWindow 按需挂载并移动同一 WebContentsView，主窗口关闭时隐藏，退出时释放。工作区继续由 Dashboard 管理并兼容快捷选择。独立记忆视图复用 Dashboard 编辑器和 Memory Core，只开放六种记忆操作，校验来源、主帧与页面。设置仍使用原 IPC 与 Settings Controller。
- `workbench-state.json` 保存窗口位置、当前模块、工作区子页和外观。首次继承 Chat Studio 的外观偏好，右键主题按钮跟随系统。语言走全局设置。会话、项目、记忆沿用原数据源，切换和弹出期间保留页面状态，重启不自动弹出窗口。
- 隔离验收可运行 `./node_modules/.bin/electron scripts/verify-workbench-electron.cjs`。实际 Electron 页面、Chat Service 和临时 SQLite 架构项目通过切换、五模块弹出与收回、工作区与记忆并排、草稿、项目、筛选、设置页签、主题、双语、隐藏重开和悬浮栏按钮验证。桌宠外围服务、设置、工作区和记忆数据使用隔离夹具，无真实模型或外部执行调用。
- 定向测试覆盖工作台状态迁移、记忆 IPC、Dock、悬浮栏、聊天、Dashboard 和设置等。四项旧失败均在 `96073fd1` 复现，涉及 Dashboard 的 macOS 焦点次数、额度源码断言、抽取函数缺少 wt 和菜单的旧客户端启动列表。未改动这些既有预期。
- `npm run deploy:mac` 已部署至 `/Applications/Character OS.app`。原签名 Character OS Local Development 和指定要求保持不变。主程序与四个 Helper 验签通过，31 个运行文件打包后逐一核对通过，提交前只移除两个记忆脚本的末尾空行，模型配置摘要未变，历史文件存在，本地 23333 服务返回 HTTP 200。未开展 Phase 9.2。

## Phase 8 · Software Factory 与 Architecture 正式入口

2026-12-15，自 `d5c517dc` 继续，仍在 `feature/character-mas-runtime-v1`。长期方向为 **Software Factory（软件工厂）**。一句话，得到一个成熟的软件。人类是最高权限的总工程师，默认全自动，必要时全可控。普通聊天继续单智能体，项目动作走共用控制接口。新增正式界面从第一版起共用简体中文和英文词典。

- 从 Chat Studio 侧栏「架构」、桌宠菜单或 `--open-architecture` 进入。正式窗口沿用已确认的三层画布、自由拓扑、检查器与底部 Dock，复用原型样式、图标与中英字典。教程单独隔离。先读 [Phase 8 架构与使用说明](docs/project/mas-runtime-phase-8.md)、[脱敏回执](docs/project/mas-phase-8-studio.trace.json) 和 [DESIGN.md](design/architecture-studio/DESIGN.md)。
- `src/mas/studio-control.js` 持有现有 Runtime 和 SQLite 版本库。项目角色、库定义、真实实例和运行分离。模板与文本提议通过 Diff 校验，新运行固定新版本。收紧工具和预算影响后续派发。聊天工具 `query_architecture` 只读显式共享的项目元数据，不可发送或执行。
- `capability-registry.js` 复用 AgentSpec 和 Harness 执行治理。`mcp-client.js` 仅供获授权宿主注册、发现与复核绑定，不自动运行第三方程序。受控 stdio 真实进程验收通过。正式窗口可执行本地摘要、经确认的 API 任务及 Codex 可编程只读复核。
- 隔离 Electron 正式界面通过。真实 Codex 订阅一次，空会话绑定后按实例发送，返回 `STUDIO-8-OK`。聊天注册工具核对同一实例和会话。完整 Chat Studio 工具循环用模拟模型验证，本轮无付费 API 请求。117 项定向测试含修复后复验共通过 115 项。遗留 Settings 繁中键集与 Dashboard 的 `badgeRunning` 在原始提交即可复现。
- 已用原身份 `Character OS Local Development` 部署到 `/Applications/Character OS.app`。指定要求未变，主程序与四个 Helper 验签通过，服务 HTTP 200，33 个代码及界面文件与安装包一致，模型配置校验值未变。
- 后续 Phase 9 混合 Runtime，10 自适应架构，11 剩余正式交互，12 自主项目引擎。真实付费 Harness 综合验收、ChatGPT 应用 OAuth、Antigravity 桌面终态与严格后台、原生子团队的完整强制限制、DSH、完整大型项目交付仍未完成。不要把教程、可配置项或受控验收当作已上线的执行能力。

## MAS Phase 7.2 · Mature API Agent Harness 与正式本机部署

从 `99951e7f` 接续 `feature/character-mas-runtime-v1`（上一位 Agent 在完成 Phase 7.1 提交后因额度耗尽中断，工作树干净无未提交半成品）。先读 [Phase 7.2 架构与取舍说明](docs/project/mas-runtime-phase-7-2.md) 与 [受控 HTTP 验收 Trace](docs/project/mas-phase-7-2-harness.trace.json)。普通聊天继续保持单智能体，既有 Native / Programmable 协议与回执完全保留。

- **Mature API Agent Harness（零平行运行时）**：在既有 `src/mas/` SQLite 事务账本与任务图内新增 [api-harness.js](src/mas/api-harness.js)、[context-manager.js](src/mas/context-manager.js)、[working-memory.js](src/mas/working-memory.js)、[tool-governance.js](src/mas/tool-governance.js)，并扩展 [configured-model.js](src/mas/configured-model.js)、[runtime.js](src/mas/runtime.js)、[architecture.js](src/mas/architecture.js) 与 [activity.js](src/mas/activity.js)。借鉴 LangGraph 超步检查点、OpenAI Agents SDK 结构化护栏与 Microsoft Agent Framework 分层状态思想，不引入外部重型框架依赖。
- **核心能力闭环**：支持完整 14 步流式多轮工具循环；严格分离 `modelIntents`、`approvedActions`、`executedActions`、`observedResults` 与客观 `verification`（禁止仅凭模型自述标记为已验证完成）；基于 `Model Capability Registry` 的 12 分区 Context Manager（失效条目清理、证据引用替换、原子轮次压缩、显式计入预算的可选模型辅助摘要及 6 项结构化 `pinnedState` 不变量保留）；五层隔离 Working Memory（按需检索，临时 Agent 绝不自动污染用户长期记忆）；JSON Schema 参数校验与四级副作用治理（`read-only`/`idempotent` 并行、`side-effecting` 前置落盘与去重、`approval-required` 审批挂起、崩溃结果未知时 `TOOL_OUTCOME_UNCERTAIN` fail-closed 阻塞）；角色级异构模型绑定 `createConfiguredModelCatalog`（默认继承或按角色独立绑定模型、档位与预算，锁定运行版本且零隐式切换）；跨 Driver（API + Native/Programmable）子代理异步等待（等待期释放并发槽位）与缺陷返工；无父子重复统计的资源账本与完整 Architecture 观测/回放接口。
- **验收与测试口径核实**：通过真实本地 `node:http` 流式 SSE Mock Server 与磁盘 SQLite 完成 A—H 全部验收（`129` 项定向测试 + 隔离 Electron Studio 选择器验收全部通过；本轮零新增真实付费推理，受控 Trace 已明确标记 `controlled-local-http-mock-server`）。核实此前 Phase 6（139 项）与 Phase 7.1（109 项）测试数量差异仅来自阶段定向测试文件子集范围不同，无用例缺失或回退。ChatGPT 官方订阅推理维持 Phase 7.1 未接入边界与硬输出上限准入限制。
- **正式 App 部署**：核实此前 `/Applications/Character OS.app` 仍停留在 12 月 12 日构建（尚未包含 Phase 7.1 推理档位选择器）。本轮测试通过后经 `npm run deploy:mac` 使用原有 `Character OS Local Development` 证书完成正式本地部署：designated requirement 不变，CDHash `4e02f0481a757ff08c2133c1921cb8cdd5b50b1c`，4 个 Helper 签名核验通过，运行 PID `6948`，`http://127.0.0.1:23333/state` 返回 HTTP 200，用户数据、Keychain 凭据、Accessibility 权限与回滚机制完整保留。API Agent Harness 核心目标已完整闭环，无需拆分 Phase 7.3，下一阶段进入 **Phase 8（Tool Registry、MCP / Skills 与细粒度权限体系）**。

## MAS Phase 7 · API Agent 与统一模型能力

从 `221b11c9` 接续 `feature/character-mas-runtime-v1`。先读 [Phase 7 接口与边界](docs/project/mas-runtime-phase-7.md)。Chat Studio、手机聊天和 MAS API Driver 共用 Registry。普通聊天保持单智能体。会话选择独立于模型默认，单次覆盖不持久化。旧会话非空有效档位保留，选择「默认」后跟随模型设置。Architecture 读取绑定能力、派发与回报，厂商未回显的档位为未知。

- DeepSeek 官方目录实测 Flash 和 V4 Pro 均支持 low、high、max，默认 high，none 走关闭思考。保留旧 deepseek-chat 配置。109 项定向测试和隔离 Electron 验收通过。推理使用 Mock，本轮零付费推理，Phase 6 的一次性授权已用完。
- ChatGPT 计划推理仅完成受限协议适配，尚无应用注册、OAuth 宿主或用户授权，正式界面标记未接入。不得借用其他客户端凭据。当前 MAS 要求服务端硬输出上限，预览通道不满足。Phase 8 继续 Tool Registry 与权限约束，保留原三 Driver 任务审批、执行和审计合同。

## MAS Phase 6 · Programmable Agent Provider

从 `801cb2d0` 沿用 `feature/character-mas-runtime-v1`。先读 [Phase 6 架构与官方能力矩阵](docs/project/mas-runtime-phase-6.md)、[三 Driver 真实 Trace](docs/project/mas-phase-6-hybrid.trace.json) 和 [长期路线](docs/project/character-os-roadmap.md)。普通聊天、正式 UI、部署未改。最高验收标准仍是手机一句目标到自主制作、独立审计、返工、复验和交付。Architecture 一级模块最终应让用户追溯和控制每一层、每种 Driver 的可见活动，查询不抢焦点。

- `src/mas/programmable.js` 复用 AgentSpec、既有外部任务、原生会话和 SQLite 事件。可信宿主注入 programmableHost.authorize。先 drive，再由项目 Architecture 的 dispatchProgram 执行已准备任务。inspectProgram、resources、subscribe、replay、controlProgram、recoverProgram 和 releaseProgram 提供正式业务入口。恢复只认精确历史或已落盘回执，未知提交不得重发。当前限受控 review 任务，写入制作沿用原有执行通道。
- [Codex](docs/project/mas-phase-6-codex.trace.json) 实测 Plus、结构化结果、子线程与独立硬只读负例。[追加](docs/project/mas-phase-6-steer.trace.json) 和[中止](docs/project/mas-phase-6-interrupt.trace.json) 分开。后者确认 interrupted。子角色路径可见，未证实完整 TOML 加载，硬禁子代理和总数上限仍前置拒绝。
- [Antigravity](docs/project/mas-phase-6-antigravity.trace.json) 实测 agy CLI 后台 SUCCESS 和进程退出，使用已有额度，关闭额外 credits。套餐、桌面终态与硬只读尚未证实。CLI 与桌面不得混同。
- 三 Driver 混合委派完成并独立验算为 58。一次性 API 授权已用完，deepseek-chat 请求、deepseek-flash 回报、206 输入及 14 输出。不得重发。139 项定向测试通过。Phase 7 继续 API Agent，Phase 8 深化工具与权限，订阅推理需独立 OAuth 授权，尚未接入。多设备、账户、VPS 和完整 UI 继续冻结。

## MAS Phase 5 · Native Agent Provider 与统一运行观测

沿用 `feature/character-mas-runtime-v1`，从 `7a610226` 接续。先读 [Phase 5 合同与恢复说明](docs/project/mas-runtime-phase-5.md)、[Codex Trace](docs/project/mas-phase-5-codex.trace.json)、[Antigravity Trace](docs/project/mas-phase-5-antigravity.trace.json)和[长期路线](docs/project/character-os-roadmap.md)。普通聊天、正式前端和部署保持原状。

**最高标准**仍是手机一句目标，系统自主组织、实际制作、多轮独立审计、返工、复验并返回证据。Character OS 中任何可观测的智能体活动，都应当能够通过正式前端找到其来源、上下文、实际行为、当前状态和最终结果。L1/L2/L3 的 Native、Programmable、API 均遵守。前端须能沿项目、组织、角色、实例追到原生目录、会话、运行和子代理，反查任务，查看实际通信、输入输出、权限、工具、交付物与资源，订阅和回放，按授权干预。查询不聚焦。打开客户端由用户主动触发。取消 MAS、停止监督与确认原生中止分开记录。

- `runtime.native` 提供持久绑定、认领、释放、公开活动补录和精确控制。`runtime.architecture(projectId)` 提供 graph、inspect、detail、reverse、inventory、replay、subscribe、openNative、control 和 controlNative。继续复用 AgentSpec、Message Bus、Blackboard、Task Graph、原审批与委派账本。恢复先查原票据和回合，未知状态禁止自动重发。
- 两次真实混合组织均由已配置 API 角色询证，L2 桌面原生角色提问后续接，L3 枚举合成原文件。两次均得到 70 + 10 + 0 = 80。Codex 专用会话创建后遇旧运行超时，核实身份再绑定，两次后台回合完成，原生子代理有启动、完成及 70 分钟结果。Antigravity 独立桌面版在用户一次性授权下新建专用会话，完成两轮实测，回复与空闲均核实，厂商终态未知。未更改严格后台偏好。本次授权已用完，不得复用旧会话或重跑派发。
- 122 项定向测试通过。原生只读、子代理数量或禁用均无硬保证，要求严格时拒绝。原生控制依赖精确活动回合与单独审批。Phase 6 继续接入 Programmable Driver，复用同一权限、预算、事件、子代理和控制接口，补齐流式事件和程序可强制的工具边界。维护独立桌面版与 CLI 的证据区分。

## MAS Phase 4 · 统一智能体规格和架构合同

**最高产品标准**是用户在手机只发一句目标，系统在授权范围内自选协作架构、角色、模型与工具，完成多轮制作、独立审计、返工、客观复验并交付成果、证据与报告。只有必要授权、重大决策或真实阻塞需要用户介入。Architecture 将与 Chat、Workspace、Memory、Settings 并列，所有用户配置、检查与控制最终必须可以通过正式前端完成，无需手写文件或运行 CLI。集中建设三层混合 MAS，暂停多设备、统一账号、跨设备记忆同步、原创角色及其他非核心功能。见[长期路线](docs/project/character-os-roadmap.md)。

- 从 `72d45d0f` 接续 `feature/character-mas-runtime-v1`。先读[架构合同、接口和复现说明](docs/project/mas-runtime-phase-4.md)及[真实验收 Trace](docs/project/mas-phase-4-architecture.trace.json)。入口为 `createMasRuntime(...).architecture(projectId)`。新增 SQLite 版本表，运行固定规格与授权。旧记录可读，原 Organization 和 Society 动态角色走同一绑定、上下文和准入检查。
- 真实 API 正例使用既有 `deepseek-chat`，供应商回报 `deepseek-flash`。5 个实例、8 个任务、6 次模型调用、2,070 Token、4 条消息。L1 委派给已有 L2，L2 创建同层子代理并向独立同事询证，L3 从合成原始记录复算 30 − 19 = 11。另一次明确诱发的受控请求使用真实 API 176 Token，收到 `MANAGED_DENIED`，实例数保持 1。转发、递归、并发预算和原生回执使用受控测试。109 项定向测试通过。
- 当前内部业务接口可供前端接线，未修改正式 UI、普通聊天或 VPS。Manual 严格固定，Template 只支持省略明确可选的角色。Automatic 沿用现有策略。每次运行仍固定一个 API 档案。未新派发 Codex 或 Antigravity。厂商内部团队不可观测，不能保证禁用原生子代理或硬只读。Programmable 暂无已验证执行适配器。
- 下一步为 Native Agent Provider，优先验证精确会话、生命周期事件和可强制控制项，Antigravity 留待同项目获准会话。再按长期路线推进程序化接入、API 深化、工具、混合运行时、自适应、正式前端、自主项目、长时可靠性和手机真机验收。

## MAS Phase 3 · Society Engine 与独立审计

**最高验收标准**是用户在手机上只发一句自然语言目标。系统理解目标与约束、评估复杂度、自选单智能体或多智能体、动态建组并迭代下属指令，调度已批准模型及 Codex、Antigravity 完成研究、规划、设计与制作，多轮独立审计、自主返工、客观复验后向手机交付成果、证据和报告。只在必要授权、重大决策或真实阻塞时请用户介入。见 [长期架构原则](docs/project/character-os-roadmap.md)。

- 从 `7d3386e0` 接续 `feature/character-mas-runtime-v1`。在 Organization 原任务图内实现 `createDeliberation` 与 `createOrganization(runtime, options)` 的前置咨询、交付后审计和返工衔接，沿用既有预算、消息、Blackboard、项目授权与原生监督。[架构、复现及 Phase 4 接口](docs/project/mas-runtime-phase-3.md)
- [独立判断](docs/project/mas-phase-3-debate.trace.json) 的三名真实参与者起初分别选 B、A、C，交换了两次质疑和一次反例。复算 A/B/C 为 9/10/8，最终选择 C。[错误共识](docs/project/mas-phase-3-consensus.trace.json) 使用明确注入的错误证明，三人看到规范化后的重复键后全部改判。
- 用户指定的测试项目中，[可用性首试](docs/project/mas-phase-3-availability.trace.json) 在一个 Codex 回合内自行修正，审计失败，保留作负例。[错误预算闭环](docs/project/mas-phase-3-hybrid.trace.json) 一次批准、两次真实 Codex 完成回执。两名审计者发现负值被截断，对应修复值却分歧为 −60 和 −40。程序核定 −60。首次修复计划和首组修后复验的回复未通过校验，在原批准内分别恢复认知步骤，未重发原生任务。两名新审计者和确定性检查通过。Antigravity 在线，无同项目可批准会话，未派发。
- 94 项定向测试通过。内部实验入口保留，未改普通聊天、移动端、正式安装包及 VPS。全局架构选择与同题成本评估移至后续 Adaptive Architecture，保留失败样本。原生 Antigravity 仍需精确会话验收。

## MAS Phase 2 · 层级自治与原生动态返工

- 在 `feature/character-mas-runtime-v1` 从 `5faf7d15` 接续。Organization Engine 提供递归主管、局部预算、版本化任务图、任务与进度账本、独立验证和返工。原生派发复用一次项目批准、Agent Registry、额度预检、Task Store 和监督调度，可信原生终态与文件证据同时回填 MAS。 [架构、复现与 Phase 3 接口](docs/project/mas-runtime-phase-2.md)
- 真实层级验收用 DeepSeek 动态构建四层组织。Atlas 与 Cedar 两个独立 Worker 的请求重叠约 456 毫秒，主管合并设备清单，确定性检查通过。8 次模型调用、9,218 Token。 [层级 Trace](docs/project/mas-phase-2-organization.trace.json)
- 在用户指定的 `character-os-acceptance-test` 内复用精确 Codex 测试会话。一次项目批准，两个真实 `codex-queue` 派发和两个可信终态。首轮写出预置的错误计数，独立检查发现 3 应为 2。首次返工提案被范围校验拒绝，原授权内修正计划并真实派发一次返工，未重放首轮，最终两组计数均为 2。原有工作区文件与基线一致。Antigravity 在线，缺同项目的获准会话，本轮无原生派发。 [原生 Trace](docs/project/mas-phase-2-native.trace.json)

## MAS Phase 1 · 本地多智能体运行时

- 从 `77d9590f` 建立 `feature/character-mas-runtime-v1`。`src/mas/` 提供 SQLite 运行账本、角色定义与实例、任务依赖、独立收件箱、共享 Blackboard、资源治理和可导出 Trace。通过 `scripts/mas-experiment.js` 显式运行，复用现有模型档案、请求客户端和 Telemetry。原生执行提案可交给已有确认卡，验收没有派发 Codex 或 Antigravity 任务。
- 已配置的 `deepseek-chat` 完成两种真实闭环，供应商报告模型为 `deepseek-flash`。中心调度动态创建两位独立工作者，并行算出 35 与 20，经独立检查器核验合计 55，消耗 606 Token。横向通信交换两条证据、两条质疑和两条回应，设施 Agent 更新为「都不合格」，发言人 Agent 保留与证据不符的 B。检查器记录分歧，消耗 1,756 Token。 [中心 Trace](docs/project/mas-phase-1-centralized.trace.json) · [横向 Trace](docs/project/mas-phase-1-society.trace.json)
- 对重启断点、任务和消息去重、上下文隔离、权限上限、预算、并发认领和证据追溯完成定向自动化验证。单 Agent 账本基线通过受控测试。原生回执接入任务图、完整 Organization/Society 策略与统一额度池仍待后续实现。 [ADR、复现命令与 Phase 2 接口](docs/project/mas-runtime-phase-1.md)

## Phase 8.2 · Mobile Workspace v2 生产实现与部署

- 从 `da2bf49c` 接续，完整保留 `design/mobile-workspace-v2/` 中两轮高保真设计原型与 `DESIGN.md` 交接规范，将设计落地为正式可用的 Mobile Workspace v2（业务实现 checkpoint `a84590ff`）。提取 `mobile/tokens.css` 与 24px 网格 1.6 线宽 SVG 图标集（`mobile/icons.js`）作为四个页面共享的设计系统底座，保留 Chat、Workspace、Memory、Settings 四模块及既有配对、端到端加密、流式对话、项目审批、后台执行、事件恢复、报告与核验文件下载、客户端撤销能力。
- 建立纯逻辑真实数据适配层 `mobile/workspace-adapter.js`，与 `design/mobile-workspace-v2/mock-data.js` 严格物理隔离（生产构建不含任何 mock 数据或模拟回退）：
  - **四类额度池与剩余语义**：完整呈现 `Codex`、`Gemini Chat`、`Antigravity · Gemini`、`Antigravity · Claude/GPT`（及动态扩展池），直接读取 Core API 的 `remainingPercent`（100% 满条、0% 空条，零二次 `100 - x` 反转），按真实返回周期数同时展示（不虚构缺失窗口），沿用后端 `ok` / `stale` / `expired` / `unknown` 与 `disabled` 语义及对齐列宽、分段刻度条。
  - **Quota Intelligence 与调度概览**：复用 `/quota/intelligence`（`view=summary` 与展开时按需读取 `view=window`）展示实测容量估计及区间、每 1% 消耗率、同类回合余量、API 公开费率等效参考（明确标注非实付账单及未计价记录数）与已核实周期的实测 Token 分布，无可靠样本时显示样本不足且不生成虚假趋势线；底部调度栏综合客户端在线状态、可后台投递会话、共享额度池新鲜度及重置时间输出客观可用状态，不按最大百分比盲目推荐，也不发起后台 LLM 调用。
  - **Agent、项目与今日统计**：Agent 列表与项目组件均为数据驱动（不写死为两个客户端，预留多智能体扩展）；严格区分进程在线、工作中、等待确认、空闲与状态未知；等待额度的项目仅在后端存在真实未来 `quotaWait.resetAt` 时显示预计恢复倒计时；今日统计接入 `/telemetry/usage`（0–1 缓存命中率正确换算百分比、已定价小计与未计价披露）与 `/telemetry/generation`（仅在同口径样本 ≥ 3 条时绘制速度趋势线），历史抽屉按需读取近 7 个本地日趋势与各端占比。
- 完成配对权限本地化（`mobile/scopes.js` 与 `src/settings-network.js`）：将 `read`、`chat`、`prepare`、`approve`、`control`、`memory`、`reports`、`preferences`、`artifacts` 九项范围替换为清晰中文名称与权限说明，底层权限 ID、授权校验与安全边界不变。本轮未改动 Mac 核心业务代码，未重新签名或重启 `/Applications/Character OS.app`（避免触发新的 macOS 钥匙串授权；Mac Settings 界面权限文案随源码提交，将在下次桌面打包时生效）。
- 7 项定向合同与适配器测试（`test/character-mobile-contract.test.js`、`test/mobile-workspace-adapter.test.js`）全部通过。在正式 Caddy CSP（`style-src 'self'`，零内联样式违规、零控制台错误）下完成 `360×780`、`390×844`、`430×932` 与 `1280×800` 深浅色浏览器对照验收，确认离线与额度耗尽横幅零横向溢出、0% 额度条维持 `6px`、桌面端今日统计 2×2 无裁切、详情抽屉三种关闭路径及核验交付物下载正常。物理手机安全区域（刘海／底部 Home 指示条）与真实触屏下拉手势留待用户实机核验。
- 构建正式静态产物 `dist/character-mobile-v1.tar.gz`（无 macOS 扩展属性干净包 SHA-256 `0286f9a212649c50b5023fb774c3258cb3f37bd597e50ee9d980f032e0fb7479`，包含 `app-7a0dd5d385397673.js`、`style-aea9786f16557f0f.css` 与 `character-shell-18cc80e5ece0257e` Service Worker，安装后 `skipWaiting()` + `clients.claim()` 自动更新主屏幕 PWA 壳并保留 IndexedDB 既有配对）。已发布至 VPS `/opt/character-mobile/releases/a84590ff` 并原子切换 `/opt/character-mobile/current`（保留上一版 `97bdd65e` 供原子回滚）。公网核验 `https://character.junyuchen.ai/`、新版 JS/CSS/SW、`https://relay.junyuchen.ai/healthz` 与个人站点均返回 HTTP 200，`character-relay`、`character-relay-https`、`xray`、`ssh` 四个服务均为 `active`。
- 从部署记录提交 `5316cc8b` 接续收尾。VPS 静态链接指向 `a84590ff`，公网 Chrome 实际加载新版 JS。独立验收浏览器从已安装的旧版缓存 `character-shell-93ebf1717bcc652b` 更新到 `character-shell-18cc80e5ece0257e`。在隔离浏览器配置中沿用已批准验收凭据，升级前后 IndexedDB 配对密文一致，重载后自动在线并读取真实业务数据。
- 公网 Workspace 与已配对 Core API 同步核对四池八个周期的剩余值。5 小时／周额度快照为 Codex 69%／95%、Gemini Chat 100%／99%、Antigravity Gemini 0%／45%、Antigravity Claude/GPT 26%／57%。0% 实际为空条，100% 为满条。界面显示 Codex 工作中、Antigravity 空闲，配对 API 显示 Codex `running_task`、Antigravity `online`。
- Relay 与 Caddy 均为 `active`，公网证书校验通过，Relay 公网与回环健康接口返回 `ok`。Xray 保留原进程及端口，SSH 实际登录和 `ssh.socket` 正常，个人网站返回 HTTP 200。Mac 回环健康返回 HTTP 200。安装包 CDHash `9fd0aa98ca10d9cd8e20c4c7f2557b5d38b4cb7b` 内的 `src/settings-network.js` 仍使用英文 `Scope` 标签，中文化随下次桌面版本发布。本次只更新交接，沿用既有部署。物理手机的安全区域和触屏手势仍由用户实机验证。

## Phase 8 · Mobile Web App v1

- 从 `060b33c6` 建立 `feature/character-mobile-web-v1`，业务实现与已部署产物对应 `97bdd65e`。手机与桌面浏览器共享 Chat、Workspace、Memory、Settings，沿用既有 Mac 数据、Core API、Relay 与端到端 SDK。构建入口 `npm run build:mobile`，当前静态包 `dist/character-mobile-v1.tar.gz`，SHA-256 `3d057368da261f34c00761a5c644350e3c83ce2d6281bd16d44fad3e5998fe51`。安装、手机验收、存储和维护见 [Mobile Web App v1](mobile/README.md)。
- 公网前端 `https://character.junyuchen.ai` 已部署至 VPS 的独立静态 release，由原 Caddy 提供 HTTPS。Let's Encrypt YE1 证书通过主机名与链校验，有效至北京时间 2027-03-12 02:43。公网 Relay 仅新增该 HTTPS Origin 的指定预检与 WSS 许可，未批准 Origin 返回 403。Mac Core API 仍监听 `127.0.0.1:23333`。现有 Xray 与 SSH 保持进程及监听，个人站点 HTTP 200，部署前备份了 Relay 配置与 SQLite。
- Mac Core API 新增最新普通轮次编辑与重试、全局模型设置、记忆可见性收窄，以及已完成项目核验文件读取。下载和全局模型配置分别需要新批准 `artifacts` 与 `preferences` 范围。正式 Mac App 签名部署一次，CDHash `9fd0aa98ca10d9cd8e20c4c7f2557b5d38b4cb7b`，四个 Helper 和初始健康检查通过，现有配对及数据保留。接口见 [Core API v1](docs/project/core-api-v1.md)。
- 本机真实 Chrome 通过移动宽度、缩小视口中的输入栏、桌面布局、浏览器配对、流式样本、项目批准、关闭页面后继续、重新打开恢复、样本文件下载及客户端撤销。7 项定向合同测试通过。正式公网 Chrome 通过 HTTPS、未认证 401、本机双端指纹核对和配对批准。正式站点 PWA manifest 无 Chrome 安装条件错误，Service Worker 只缓存六项静态资源，模拟断网可打开应用壳。
- 从 `ca507ffb` 接续完成真实公网验收。原浏览器配对和聊天 `dd302708-f2b6-48cc-99a6-b2c69df44ed9` 保留。首次钥匙串读取失败后，Electron 同一进程持续返回凭据存储不可用，历史确认原首问未受理。用户明确允许在项目终态后重开同一签名 App 一次并放行钥匙串。原聊天只提交一次被受理的首问和一次续问，`deepseek-chat` 返回 `orbit fern` 和 `fern`，两轮均有 `chat.stream` 事件。公网 Chrome 与正式 Studio 显示同一聊天、两轮回复、项目回执和同一模型绑定。
- 正式 Workspace 读取时显示 Codex 执行中、Antigravity 在线。实际短周期／周周期剩余额度依次为 Codex 90%／98%、Antigravity Gemini 100%／71%、Antigravity Claude/GPT 100%／94%。
- 公网网页提交并批准只读项目 `goal:1487f106-eaf4-44f3-b903-36d3f8993bc4`。关闭验收标签页时还没有投递，随后在标签页关闭期间观察到 Mac 定位会话并收到首次入队确认。重新打开网页后恢复项目进度。低档位 `gpt-6.2-sol` 原生回合 `01a269e0-ffe2-7101-b776-67501ac07843` 读取 `relay/README.md` 并报告 Node.js 24，回合 `01a269e1-764d-7bf2-bbdf-00b90045d692` 返回 `review_pass`。网页收到最终成功回执 `msg_5f8a3c2fddfc41ae` 并下载已批准文件，5,070 字节，SHA-256 `144679c3eaf916117fbf3fdb634a3e2938ba4ec593fadfb46dd28759fa89fe81`，与 Mac 原件一致。
- Mac Settings 仅撤销 `Mobile v1 Browser Acceptance`。同一公网浏览器显示配对失效、清除保存的配对并隐藏业务页面。其余两项配对保留，独立 Relay 验收客户端仍能查询在线设备和 Core API。沿用原正式签名和前端发布产物。iOS Safari 与 Android Chrome 物理实机由用户按 [手机步骤](mobile/README.md#手机安装与实机验收) 验收。

## Phase 7.3 · Character Relay 正式部署

- 从 `1e948f02` 建立 `feature/character-relay-deployment-v1`。2026-12-11 在新加坡 Ubuntu 24.04.4 LTS x86_64 VPS 安装现有 Relay 独立包，Node 24.24.0 和 Caddy 2.11.9 使用独立运行时目录。`character-relay.service` 已启用并运行，监听 `127.0.0.1:8787`，回环 `/healthz` 返回 200，未认证 `/v1/devices` 返回 401。SQLite 在线备份以 `0600` 保存，`PRAGMA quick_check` 通过。两套 systemd unit、配置及维护流程见 [生产部署手册](relay/deploy/README.md)。
- 从部署 checkpoint `c50c7db2` 接续。用户添加仅 DNS 的 A 记录，两台 Cloudflare 权威服务器均返回 `168.144.141.239`。公网 HTTPS/WSS 入口为 `https://relay.junyuchen.ai` 和 `wss://relay.junyuchen.ai/v1/connect`。Mac 直连该 VPS 的公开 IP，按域名核验证书链和 SAN，公网 `/healthz` 返回 200。Let's Encrypt YE2 证书有效至北京时间 2027-03-11 22:33。Caddy 后台证书维护已运行，取得 ACME 续期窗口 2027-02-09 01:17 至 02-10 20:28（北京时间，以 CA 后续更新为准）。重启 HTTPS 服务后复用同一证书，首次实际续期待进入窗口。Relay 和 HTTPS 两个 systemd unit 开机启用，均为 `Restart=on-failure`。
- 沿用现有签名 App，通过 Settings 启用正式远程访问。独立客户端核对指纹后在 Mac 本机获批 `read`、`chat`、`prepare`、`approve`、`reports`。Studio 关闭。公网未认证设备查询 HTTP 401，未批准 Origin HTTP 403，公网 `/api/v1` HTTP 404。Mac 的 Core API 仍绑定 `127.0.0.1:23333`。保留主验收配对，另一只读客户尝试写入收到 `SCOPE_REQUIRED`，撤销后活动流关闭，再请求收到 `UNAUTHORIZED`。
- 独立客户端通过公网 Relay 见到 `deepseek-chat` 两轮流式事件和最终历史，分别为 `spruce beacon` 和 `spruce`。Agent 查询识别 Codex 与 Antigravity 在线状态。实际配额快照短窗／周窗余量为 Codex 98%／75%、Antigravity Gemini 100%／71%、Antigravity Claude/GPT 100%／94%。
- 只读公网项目 `goal:ef099e82-5df0-4d49-ab42-8492cf9a567b` 接收授权卡，错误版本号被拒绝，同键重放返回同一批准，换键再次批准被拒绝。专用 Codex 会话完成 `gpt-6.2-sol` low 的两个真实后台回合 `01a265be-c612-7fc2-be70-609b08ea8167`、`01a265bf-0347-7ad0-82c4-2deeaa78a76f`，分别报告 `127.0.0.1:8787` 与 `review_pass`。客户端收到 `project.completed`、最终报告和聊天成功回执 `msg_8401995f5a5b4669`。复核在同一专用会话内完成，文件哈希一致，无写入、返工或中心规划。无扩展名的 Caddyfile 属于核验范围，交付通过报告和回执呈现。
- 单独重启 Relay 后，旧活动流断开，Mac 自动上线并沿用原配对，独立客户端用保存的游标恢复后续事件。单独重启 Caddy 后设备也自动恢复。SSH 和 Xray 进程、监听端口保持一致，个人站点公网 HTTP 200。VPS 为 1 vCPU、961 MiB RAM、24 GiB 根盘、无 Swap。公网验收后采样 Relay/Caddy RSS 约 59/49 MiB，SQLite 与 TLS 状态目录为 60/80 KiB，服务日志正文约 0.7/7.4 KiB，应用及独立运行时约 257 MiB。
- [Mobile Web App 接入基线](docs/project/character-mobile-web-handoff.md) 记录公网地址、SDK、跨源工作和移动端首轮验收。SDK 的 Safari 17／Chrome 120 目标打包通过，产物约 27 KB。移动实机和 `character.junyuchen.ai` 跨源接入留待下一阶段。

## Phase 7.2 · Character Network v1

- 从 `0a6fae4b` 建立 `feature/character-network-v1`。实现 checkpoint `00a1ea51`，真实 Codex 回合归属修复及 Relay 依赖更新 `ca5dc641`。Mac 主进程主动连接 Relay，保留回环 `/api/v1` 和由原服务生成的项目授权、幂等及 SSE。初次配对由 Mac Settings 核对指纹、选择范围并在原生弹窗批准。使用短期访问令牌、可单独撤销的刷新凭据、Web Crypto HKDF 和 Compact JWE。Relay SQLite 仅保存设备和客户端路由身份、刷新凭据摘要及期限。安装、部署包及 Web SDK 见 [Network v1](docs/project/character-network-v1.md) 和 [Relay 部署手册](relay/README.md)。
- 上一轮正式包经独立回环 Relay 通过两轮真实流式对话并正确完成追问，读到 Codex 和 Antigravity 实际额度。本次续作沿用原配对，仅读取已有验收结果。撤销另一个实机样本客户端后，其活动事件流关闭、新请求被拒绝，原客户端仍在线。验证未认证 HTTP 401、只读凭据拒绝写入、断开独立客户端后重放确认和项目事件、Relay 重启后沿用配对、同键重试与换键重复批准。受控测试验证错密钥设备证明、旧握手重放、方向密钥和密文帧。实机 SQLite 及 WAL 未检出验收正文、端到端密钥或原始刷新凭据。独立包在回环通过 HTTPS/WSS 配对和密文请求。
- 实际项目 `goal:00902162-59d4-4853-91b6-69b605e826d6` 经 Relay 接收并批准确认卡。原生 Codex 回合 `01a263d5-577e-7911-8543-3f66861a1ced` 完成只读执行，Relay 返回任务 `428ecb74-10c2-4b37-a092-06d141e641a0` 的 `completed`、真实报告 `character-relay` 和已核验文件 `relay/package.json`。原阶段的复核受后台就绪条件阻塞，4,000 Token 预留的后续卡在模型调用和投递前停止。用户明确批准一次只读复核及 12,000 Token 预留，最终阶段 `goal:8e99a4e7-3117-4ccc-b60b-d397ccb0035b` 在另一条独立 Codex 会话收到一次后台投递。原生回合 `01a263d9-46cf-7600-95d0-b5762766b422` 完成并返回 `review_pass`。Relay 客户端获取了 `project.completed`、最终报告、状态为 `verified_file` 的交付物和原聊天成功回执 `msg_82d968cff0ab43ac`。文件 SHA-256 一致。该复核耗时 81 秒，一次中心规划实际报告 834 Token，返工和重复投递均为零。系统钥匙串放行后沿用同一批准和连接恢复流程。
- 实测发现一条更早的 Codex 回合已经返回真实结果，旧 reader 把同轮 harness 环境当成批准的指令。修复后按原生 `user.text` 来源和精确 turn ID 归属，重启自动恢复旧任务 `bca9faa5-f510-4ee0-96b8-e54ea7272ef3`，Relay 可读到原生回合 `01a263cc-ef69-74c0-9072-284b09a1f526` 与 `clawd-on-desk` 报告。此修复签名版 CDHash `9f9b8777d4137114865aa13293b56baf85c20dc9`，四个 Helper 核验通过，`/state` HTTP 200，15 个本轮业务文件与包内源码逐字节一致。Studio 关闭期间完成项目投递和任务回执。44 项定向测试通过。
- 独立 Relay 包锁定 `ws 8.23.2`，本机干净安装审计为零。用修复后的 Relay 包重启原回环监听并复用 SQLite，原配对自动恢复。运行一个设备及验收客户端时采样 RSS 52,960 KiB（51.7 MiB），瞬时 CPU 0.0%，SQLite 目录含 WAL 与 SHM 共 64 KiB。资源数据为 macOS 本机采样。VPS 安装及 DNS 变更需另行授权。

## Phase 7.1 · Character Core API v1

- 从冻结提交 `1361f1e1` 建立 `feature/character-core-api-v1`，Intelligence 分支保留该提交。实现 checkpoint 为 `3995cdcd`。Electron 主进程在现有回环监听器提供 `/api/v1` JSON 与 SSE，复用 Studio 的 ChatService、记忆、Task Store、Runtime、Agent Registry、Telemetry 和 Quota Intelligence。独立客户端由本机账号创建带范围的 Bearer 凭据。确认卡按聊天和版本绑定，HTTP 执行请求有持久幂等记录，原生投递继续由原授权账本约束。接口、离线 OpenAPI 导出、重连及 VPS 设备配对方向见 [Core API v1](docs/project/core-api-v1.md)。
- 独立终端客户端实测身份校验、未认证 HTTP 401、浏览器 Origin HTTP 403、60 条既有聊天和 Codex／Antigravity 会话。默认 `deepseek-chat` 实际流式返回 `cedar orbit`，同一聊天追问返回 `cedar`。同键重发返回原消息 ID。上海时间 04:00 前后的实际快照显示 Codex 短窗／周窗为 55%／93%，Antigravity Gemini 为 100%／71%，Claude/GPT 为 100%／94%。7 天历史查询返回五类客户端分组，Codex 短窗容量接口返回 `ok`。
- 只读 CSV 项目验收生成两张同范围确认卡。拒绝第一张未建项目，批准第二张后重复键重放、换键重复决定被拒绝。SSE 从等待态断开，重连读到后台运行快照并重放定位、入队事件。项目 `goal:3d2bd055-6dac-46ef-b388-ff496a115358` 只入队一次，六分钟内未出现原生开跑或终态，按原授权截止变为 `blocked` 并写回原聊天。第二条独立只读委托 `38f7d56e-1913-43fa-b964-27c2aaa01c26` 入队，Codex 原生 daemon 报已有活动写入者。手动打开精确会话后仍未看到原生回合。实际完成报告和成功交付回执是本轮未通过的验收项。没有重新投递已有任务，也没有继续开发计时器。
- 实机 Studio 显示同一份两轮聊天、项目受阻回执和队列任务回执。关闭 Studio 后，API 仍可读四条聊天消息和容量估计。首次真实模型解密等待 macOS 钥匙串，系统解除等待后完成两轮。62 项定向测试通过。最终 checkpoint `5358461e` 补齐 hook 会话 ID 和已编码项目 ID，两个 Core API 定向用例复验通过。最终安装的 `Character OS Local Development` 签名 CDHash 为 `da6e8c11d2ceb20675ba535196ed71a795e9f259`，指定签名要求一致，四个 Helper 核验通过，`/state` 返回 HTTP 200，包内 11 个本轮业务源码逐字节一致。应用重启后旧 SSE 游标返回 `reset`，原聊天、批准记录及项目状态可重新读取。Windows 和 Linux 的独立客户端与安装仍待实机验证。
- 自动审批拒绝向另一条冷会话新增验收投递，要求用户明确授权该目标。当前待验证项是原生执行启动、实际交付与成功回执。

## Intelligence Final 5 · 本地 Intelligence v1 有条件冻结

- 从 `d19de538` 接续。雾杉真实缺陷在原聊天的新阶段获批一次，Character OS 自主生成修复与复验指令各一轮，实际严格后台投递两次，全部使用原专用 Codex 会话。离屏复验确认 31 秒和 47 秒两条记录在两页分别刷新后均保留，总计 1 分 18 秒。只修改了交付物 `outputs/app.js`，三份其他文件未变。
- 正式 App 曾因解析器只接受字符串而误报证据不足。补齐结构化证据后一次签名部署，自动使用既有回合和文件证据向原聊天补发成功回执，无新增规划、投递或批准。31 项定向测试通过。已安装 CDHash `9594f237ef19df11b60bbb9e6ab941d0fc37b51f`，签名要求沿用，4 个 Helper 校验通过，健康接口 HTTP 200。
- 本地 Intelligence v1 有条件冻结。一次授权下的修复、后续复验与成功回执已验证。跨 Agent 交接属于之前独立阶段。额度等待跨重置、后续返工和异常防重投有受控证据，实机覆盖见 [综合验收报告](docs/project/intelligence-final-acceptance.md#intelligence-final-5--真实缺陷修复与复验)。冻结边界见 [Core API 前期接口清单](docs/project/core-api-local-contracts.md)。

## Intelligence Final 4 · 只读复核与断点接续

- 接续 `266717b3`。原雾杉阶段已终止且执行预算已过。现有四个交付文件及此前独立功能检查保留。首次独立只读阶段获批后停在后台预检，规划和投递均为 0，原有记录保持终态。
- 凭据读取移到持久化规划请求之前。凭据不可读时可在有效授权和原截止时间内继续。无法确定是否已发送的请求保留防重放约束。已批准的会话后台预检失败后只复查一次，再按严格后台结果处理。
- 新规划阶段可批准最多 120 分钟活动预算，默认 15 分钟。额度等待仍需明确授权，按已核实的重置点恢复剩余执行预算。29 项定向测试通过。正式 App 沿用原签名要求，四个 Helper 核验通过，安装包业务代码与源码一致，CDHash `5ed5ffb2ca6a34fe825196b90bf1180252aa6796`。
- 钥匙串授权后保留正式 App 进程 `54803`。在原聊天另批一次只读阶段，自动规划与后台投递各 1 次，专用 Codex 回合在 Studio 关闭时完成。离屏复核发现双页面保存会覆盖旧历史。Character OS 按只读边界自动停止并写回原聊天，未派发开发或返工，四个交付文件的 SHA-256 与复核前一致。该回执没有包含缺陷详情，详情保存在任务报告。真实后台复核与异常回执已验证，成功交付闭环仍待验证，暂不冻结。
- 实机结果见 [综合验收报告](docs/project/intelligence-final-acceptance.md#intelligence-final-4--独立只读复核)。前期状态和授权建议见 [Core API 接口清单](docs/project/core-api-local-contracts.md)。

## Intelligence Final 3 · 异常接续与跨 Agent 复核

- 接续 `56766518`。已核实的工作可以跟随项目进入下一轮。报告缺失时仍可传递受限项目和文件证据，已终止且仅留下部分文件时优先保留成果。回执不明时监测到授权时限，期间保留写入锁且不重投。
- Antigravity 仅在本地 CLI 原生索引核实确切目录、独立会话、已知模型与空闲状态后，作为项目只读复核目标。使用原生沙箱和规划模式。修复了项目查找时丢失绝对目录、CLI 会话标记不一致，以及原生 `/plan` 前缀让权限错误无法关联的情况。现有批准账本继续消费每个唯一投递槽。
- 雾杉真实完成后台开发和跨 Agent 交接，实测一次批准、两轮生成、两次实际投递、零重投。Antigravity 读取四个文件，功能复核被其原生权限限制阻塞。正式 App 自主选择替代复核，第三次中心规划等待钥匙串后失败并停止。独立只读功能检查通过，完整自主闭环仍待验证。47 项定向测试通过。最终签名版 PID `29222`，CDHash `47a6901b92731e0dc17c5b64b7f2fd01b2122b92`。详见 [综合验收报告](docs/project/intelligence-final-acceptance.md#intelligence-final-3--雾杉迭代与异常接续) 和 [Core API 前期接口清单](docs/project/core-api-local-contracts.md)。

## 自主交付验收收尾与会话模型

- 雾杉新项目一次批准后真实后台投递 1 次，Studio 关闭后 Codex 写出全部 4 个文件。原生终态含额度错误且无最终答复。旧版误判成功后因缺报告停止，已写回原聊天。只读功能检查通过，自动复核、跨 Agent 交接及任务恢复均未发生。原任务账本保持终态。补修原生额度解析，并允许已核实成果进入授权内只读复核。详见 [Intelligence Final 验收报告](docs/project/intelligence-final-acceptance.md)。
- 复用 Model Profiles。两个聊天窗口都按会话保存模型和推理档位，新聊天沿用全局默认项。项目批准记录绑定配置 ID、模型、端点及档位。后台规划按原绑定读取凭据，模型或端点被修改、配置删除时会停止。现有项目需要更换中心模型时，在选定模型的聊天中发起项目新阶段，经确认卡核对旧配置和新配置后批准。不同聊天的规划用量沿用按聊天关联的 Telemetry，并补充项目归属。
- 83 项定向测试通过。双模型、双端点和双项目采用受控测试。正式 App 的白桦聊天 `3f77dc07` 选中本机唯一的 `deepseek-chat` 配置，切走再返回后正确回答同一测试代号。真实模型生成的只读项目预览与聊天配置的 ID、模型、端点摘要及档位一致。预览已取消，批准和投递均为 0。真实服务报告 `deepseek-flash`，共 4 次请求、45,115 Token。
- 最终签名版 PID `54588`，CDHash `27d4a9c0da6946fe86d6928d0b24c8b4f96a1422`，签名要求延续，4 个 Helper 核验通过，健康接口 HTTP 200。本轮业务文件与包内文件逐字节一致。已构建模型修复中间版后发现原生终态内的额度错误，因此最终合包多部署一次。首代本地 Intelligence 的完整自主闭环仍待实机通过。

## Intelligence Final 2 · 后台项目投递

- 从 `e65eea77` 接续。项目决策按目录或已批准原生 ID 刷新注册表，直接使用注册表的原生会话对象进行后台检查。模型工具仍返回有限摘要。Codex 在投递前重新确认桌面会话、原生 ID、项目目录及已有模型配置。目标更换目录时保持阻止投递。
- 本机 Codex 普通目录查询遗漏「雾杉」会话，`thread/list` 的原生索引查询返回准确结果。36 项定向测试通过，覆盖内部身份传递、精确目标丢失和目录变更。正式版 CDHash `8cb07b554bf6ccdca5a2d0334ca3fe16e2cbf755`，PID `17333`，沿用原签名要求，4 个 Helper 通过校验，健康接口 HTTP 200。包内 4 个业务文件与源码逐字节一致。已启动 Codex 本机后台服务，其控制套接字存在。
- 正式 Studio 的首次请求经 macOS 钥匙串放行后运行。沿用独立的 Git 项目和专用 Codex 会话，结果见上方验收记录。

## 2026-12-11 · 本地核心综合验收未通过

- 接续 `ed85fce8`。独立项目「雾杉」的正式 Studio 聊天 `0484e863` 已获得一次确认卡批准。项目首次按目录找不到专用会话，经另一个只读聊天按标题检索后，原目标重新提交才生成确认卡。已核验唯一目标为专用 Codex Desktop 会话 `01a260f9-10fc-7151-9f15-b0d0b65ae9e4`，模型 `gpt-6.2-sol / high`，额度可用。未选择开发会话。
- 任务 `goal:c5ecba8e-34df-4b9d-b028-aee5e4a6ce7d` 在首轮投递前进入 `blocked`，自动写回原聊天。决策层会话摘要遗漏后台检查所需的原生身份字段，同条件只读对照确认摘要会误判为需要前台。没有下游投递、文件或运行验收证据。保持严格后台与单次授权，未改写终态、未进行二次授权或额外开发。详见 [12 月 11 日实机记录](docs/project/intelligence-final-acceptance.md#2026-12-11-雾杉独立项目)。

## 2026-12-11 · Antigravity 交接与凭据复验

- 从 `7173842d` 接续，保留 Telemetry 去重及真实额度窗口查询。接收 7 个业务文件、3 个测试文件。主进程按配置身份及密文复用解密结果，变更、删除和退出时清理。Studio 与伴随聊天处理中文输入法确认回车及组合状态恢复，空聊天也可见错误提示。交接记录为 70 项定向测试与 6 项 macOS 输入法实测通过，未重复运行。
- 安装版 `/Applications/Character OS.app` 的 PID 始终为 `83223`，CDHash `5806c13766136389c25989334c7d083721f85064`。签名核验通过，包内 7 个业务文件与工作区逐字节一致。多次比对接收改动摘要相同，未发现 Antigravity 继续改写。未重启或重新部署。
- 同一 Studio 聊天 `d7b70894` 的首轮已在 01:07:20 完成，接续时未重发。01:18:51、01:19:01 两次自然追问均完成，未见额外钥匙串提示。交接记录有一次首次系统提示，未独立观测首次点击。三轮默认配置均为 `deepseek-chat`，服务端 Telemetry 上报 `deepseek-flash`，共 6 次 API 请求、93,808 Token，4 次 `query_quota_intelligence` 成功。末轮正确沿用同一 Plus 账号，周窗剩余 34%（12 月 15 日 23:52:24 重置），短窗剩余 80%（12 月 11 日 01:46:51 重置），均为当时的本地读数。

## 通用数据查询与额度窗口

- 从 `12530dfb` 接续。用户原会话早期工具调用使用了 `period=7d` 和 `period=yesterday`，没有发送 `start/end`。较晚的两次请求确实传了自定义起止，后端正确截取了区间。一次后续查询因问题中提到 Codex CLI 被隐式缩窄为 CLI，只剩 2 条记录，模型错误地当成了全量结果不可复现。另一次模型把工具返回的 $53.55 已定价小计写成 $186.79。没有证据表明 SQL 静默回退。新合同让明确起止优先，补齐可确定的缺失范围，并防止举例提及的客户端和额度窗口字样误改查询范围或触发桌面操作。
- 复用 Telemetry 只读查询和 Quota Intelligence 已有快照。统计返回请求、执行范围、筛选、覆盖及更新时间，支持多维分组、计数排序及固定费率参考。原生额度窗口按同一账号及重置边界配对，估算采用同一期间观察到的额度变化。已知价格以小计呈现，未知价格和可疑计数边界单独标记。57 项定向测试通过。
- 前两次正式 `deepseek-chat` 请求均查中已验证的 Plus 周窗口并返回程序折算。模型复述 UTC 时曾写错本地日期，也曾填入工具没有返回的短周期时长。最终版的查询结果附带确定性的本地时间和实际核验到的短周期。模型配置只有 `deepseek-chat`，没有切换默认模型或新增配置。
- 最终签名版 CDHash `2412c1028469e204d65da95fada7dc403d6ad877` 沿用原有 designated requirement，4 个 Helper 校验通过，本地健康接口 HTTP 200，包内 13 个业务文件与源码逐字节核对一致。北京时间 14:31:09 的只读回放观察到周窗 12 月 8 日 23:52:24 到 12 月 15 日 23:52:24，已对齐 61 个百分点及 325,434,971 个原生上报 Token。完整周窗约 5.335 亿 Token，已定价部分约 $75.71／周及 $324.5／30 天。定价空缺、计数边界和未观测的其他设备用量限制精度，区间仅表示额度读数的量化误差。
- 真实 SQLite 只读回放也核对了任意历史区间、不同区间的模型分类、指定 CLI 测试会话及历史独立额度窗。最终安装包首次模型请求停在 macOS 钥匙串授权，保留当前进程。以上额外查询的数字来自本地程序，最终版的真实模型复验仍待该授权。
- **Antigravity 接续验收与补修（2026-12-10）**：从 `54601fbd` 接续，先在用户放行钥匙串后的原签名进程（`2412c102…`）上通过 Chat Studio 默认 `deepseek-chat` 完成了用户原问题、连续追问及 4 项通用查询首轮实机验收，暴露三类真实工程缺陷：
  1. **Codex 压缩后重复计数与幽灵上下文记录（高严重度）**：长会话发生 `compacted` 后，`token_usage_record.thread_token_usage` 计入压缩消耗而 `event_msg.token_count.info.total_token_usage` 未同步计入，导致两者产生永久偏移；旧版 `src/telemetry/codex.js` 仅按 `total === nativeTotal` 去重，使得压缩后的每次请求同时落库 `scope="request"` 与重复的 `scope="counter-delta"`，并把压缩后的 `input=0, output=0, total>0` 上下文长度事件误记为用量（在原 SQLite 中累积 4,582 条重复记录与 15 条幽灵记录，令当前周窗口用量在 `query_quota_intelligence` 中被高估 34%、在 `query_telemetry_history` 中被高估 69%）。现已在 `src/telemetry/codex.js` 中按 `compacted` 与 `lastNativeUsage` 去重并过滤零输入零输出幽灵记录，并在 `src/telemetry/core.js` 的统一只读视图对历史已落库重复行做同会话相邻 1-to-1 去重（不改动原始 SQLite 文件、保留纯 `counter-delta` 旧会话）。
  2. **对比查询误拦截**：用户同时对比真实周额度窗口与滚动最近 7 天时，`src/telemetry-tools.js` 误触发 `quota_window_required` 拦截 `period="rolling_7d"`。现由 `src/telemetry/query-request.js` 识别显式滚动/日历周期对比，不再误拦。
  3. **确定性本地时间与四周推算补齐**：为 `query.js` 补齐 `coverage.local.earliestMatching`、为 `task-usage.js` 补齐 `localLastUsageAt`（消除原实测中 8 小时 UTC 误读），并为 `quota-window.js` 补充 `fourWeekTokens` / `fourWeekPricedUSD`。
- 50 项定向回归测试全过（含压缩后去重、历史 SQLite 去重、四周推算、`rolling_7d` 对比放行与本地时间字段）。重新执行一次 `npm run deploy:mac`：沿用 `Character OS Local Development` 证书，designated requirement 不变，CDHash `a27f9e2b01eb569ee908971ab05fcad410c19810`，4 个 Helper 校验通过，健康端点 `http://127.0.0.1:23333/state` HTTP 200，包内 7 个修改的业务文件与工作区逐字节一致。用户完成一次 macOS 钥匙串授权后，在正式 Chat Studio 用默认 `deepseek-chat` 完成全部 6 轮最终实机复验（会话 `610d7570`、`8a4d23a7`、`07ac98c2`、`d8d7f73e`）：
  - 原问题与追问：单次命中 `query_quota_intelligence(view="window", pool="codex", window="weekly")`，周窗口 `2026-12-08 23:52:24 → 2026-12-15 23:52:24`（本地），对齐区间 `2026-12-08 23:53:17 → 2026-12-10 14:37:45`（`0% → 63%`，剩余 `37%`，读数标记 `stale`），实测去重用量 **248,235,374** Token（`1,098` 条记录，`reportedTotalMinusInputAndOutput=0`，缓存命中率 `98.14%`），已定价小计 **$34.15**（`gpt-6.2-sol` 896 条；未定价 `codex-auto-review` + `gpt-6-luna` 202 条 / `18,853,510` Token）。推算完整周约 **3.94 亿 Token / $54.21**（区间 `$52.54–$55.99`），4 周约 **15.76 亿 Token / $216.8**（`$210.2–$223.9`），30 天（`30/7` 周）约 **16.89 亿 Token / $232.3**（`$225.2–$239.9`）；当前 5 小时短窗口（`13:01:37 → 18:01:37`）已用 100%（59.92M Token / $7.48 已定价）实际限制瞬时可用容量。
  - 4 项通用复验全部零工具报错通过：明确日期区间（`2026-12-08`–`12-10` 不含 12-10，`167,811,235` Token，最早 `2026-12-08 23:52:52`、最晚 `2026-12-09 22:48:37` 本地时间准确）、`gpt-6.2-sol` 跨日对比（12-09 `121.25M / $17.90` vs 12-10 截至目前 `107.08M / $16.11`）、指定 Codex CLI 会话 `01a25bdc-7094-77d0-bfab-750147450d4e`（`37,876` Token，`80.64%` 缓存，`$0.0187`，最后使用本地时间 `2026-12-10 01:32:04` 准确）、真实周额度窗口（`248.81M / $34.41`）对比 `rolling_7d`（`587.82M / $78.76`）一次并行通过。
  - 已确认属于 `deepseek-chat` 自身模型局限而非工程缺陷的现象：跨日对比时工具数据和正文表格均正确给出 `12-09 > 12-10`（`121.25M vs 107.08M`），但模型开篇结论句仍自相矛盾写成“12-10 已超过 12-09”；原问题首轮回复中把“4 周”标签与 `4.286` 周（30 天）数值混写、并误称 reasoning 未计入总计（追问中恢复准确）。
  - 钥匙串提示原因：本地使用自签名证书 `Character OS Local Development`，每次重新签名导致二进制 CDHash 变化，macOS `securityd` 会在首次调用 `safeStorage` 时重新校验 ACL；保持既有签名与凭据不动，不绕过权限。此前严格后台执行与综合项目验收仍维持未完整通过状态，本轮未重跑。

## Agent 感知与聊天可靠性

- 从 `78220692` 接续收窄摘录权限。结果类请求只投影选中原生回合的最终回答，委托结果只提供对应的工作报告。应用以当前用户明确提出的原始指令或历史范围为准，模型请求 `both` 不会扩大权限。确认卡、同一聊天的授权键和模型工具结果使用相同范围及摘录文本。Codex 摘录使用核实的本地 rollout 按字段读取，无法获取可核实的本地原文时保留不可用状态。29 项定向测试通过，包含模拟模型请求 `both` 后的实际工具消息检查。保留下面的六问实机记录。
- 2026-12-10 正式 Studio 用默认 `deepseek-chat` 对同一原生回合 `01a25bdc-8341…` 完成单问复验。确认卡只展示实际回答，批准一次。已核对工具结果的 `excerptScope=answer`、`excerptApproval=granted` 和原生回合身份，摘录与 rollout 完全一致，无原始指令。模型复述时额外称为「非空行」，原文只给出行数。复验未派单，原生执行回合仍为一条。一次签名部署成功，使用原有签名身份，CDHash `32829c60f3b7090c6b16b0f761e0a902637e8eb9`，4 个 Helper 校验及 HTTP 200 通过，包内 6 个业务文件与工作区逐字节一致。
- 从 `13fec457` 接续修复三处复验缺陷。桌面文字输入要求操作语境，已有明确原生回合引用时，缓存用量追问由 `get_task_usage` 读取。摘录授权由应用确认卡完成，获批后丢弃临时确认叙述并把授权结果随工具数据交给模型。历史工具证据单独作为参考上下文，回复流过滤误输出的历史序列化尾段和 DeepSeek 控制标记。61 项定向测试通过。
- 本轮签名部署沿用 `Character OS Local Development`，CDHash `3537e89dc654c96b4296af23f149884188739bfc`。4 个 Helper 和本地 HTTP 200 通过，包内 7 个变更业务文件与工作区逐字节一致。
- 2026-12-10 正式 Studio 在用户放行该签名包的钥匙串读取后，用默认 `deepseek-chat` 在同一独立聊天完成六问复验。第 1–5 问的查询都关联原生回合 `01a25bdc-8341…`，第 6 问沿用同一回合的时间。缓存追问正常读取用量，返回 30,464／37,776（约 80.6%），37,876 扣除缓存后为 7,412。实际回答与 rollout 一致，合成提示词和回答一并预览、授权一次，回复未再次索要授权。时间答复为北京时间 01:31:47 到 01:32:04，耗时 17 秒，复验时结束约 12 小时 12 分钟。六条可见回复均无历史工具序列化内容或模型控制标记，验收会话的原生执行回合仍为一条。
- 基线 `50f4bc36`。旧版按最后写入的遥测记录排序，活跃候选为空时没有单独定位已结束回合。现在先通过注册表、原生回合边界和本地 transcript 选定目标，再归集 Token。统一返回原生会话 ID、原生回合 ID、Telemetry 会话及回合引用，委托任务 ID 仍独立。原用户会话的原生与 Telemetry 引用已实测匹配。原生 `exec` 来源优先于可能继承的 Desktop 名称。
- `get_agent_activity` 查询当前、最近、最近已结束或指定回合，包括模型、档位、可验证状态、本地时间、用量和可取得的回答。 `get_task_usage` 复用同一个定位结果。Codex 原生累计计数作为独立来源使用，避免与逐请求统计叠加。Antigravity 转录可核对模型步骤和最终回复，完成时间依原生证据保留未知。已观察到启动且缺终态的回合保留为未确认执行。
- `read_session_history` 优先尝试 App Server，缺少数据时读取同一原生会话验证过的本地 rollout。转录输出只提供所请求的最终回答或用户指令。已授权的同一摘录可在当前聊天中复用，不授权未来回复或其他会话。只读查询的重复失败受限。前台及投递授权未扩展。
- 通过程序提供真实本地时间、UTC、时区、偏移和距查询时刻的间隔，并区分工具观测时间与系统当前时间。`1796835972000` 实测对应 UTC 2026-12-09 17:06:12、北京时间 2026-12-10 01:06:12。普通新聊天先用共享内存草稿；首次发送才进入历史。旧记录只有在为空、没有附加字段且任务账本无引用时才清理。
- 实机从 Codex CLI 在独立目录直接发起一次只读任务。真实回答的两个行数与文件一致。回合耗时 17 秒，原生总量 37,876，输入 37,776，其中缓存 30,464，输出 100。模拟 App Server 超时仍从实际 rollout 读出该答复与用量。也找到原用户报错回合的最终回答和原始请求，原生 ID 与旧 Telemetry 引用一致。实际 Antigravity transcript 返回回复和模型，完成时间未知。
- 正式 Chat Studio 连续三次新建后侧边栏仍为 37 条。系统钥匙串授权后，默认 `deepseek-chat` 完成真实首轮答复，首次发送才将该独立聊天加入侧边栏。脱敏请求审计记录了近期问答和当前工具结果按调用 ID 配对。
- 续作实测发现，中心模型将明确的 CLI 请求传成 Codex 全部客户端，导致内部 Guardian 回合被误选。无关转录预览已取消。工具现保留明确的客户端范围，发现和读取均排除有原生子代理证据的 Codex 会话。最终签名版 `9078c554a2c104e82268362cbecb389efdd3e135` 保留既有签名身份，4 个 Helper 通过检查，健康接口返回 HTTP 200。用真实 CLI 回合复核得缓存命中率 80.64%，去缓存后的总量 7,412，非缓存输入 7,312。
- 续作的 33 项定向测试通过。2026-12-10 用户批准 macOS 钥匙串后，在原进程和同一个 Chat Studio 验收聊天用实际默认 `deepseek-chat` 发出六问、三轮普通对话及一次对照查询。记录到 16 次真实 API 请求，工具调用及结果均按 ID 配对。普通对话三轮通过，正确继承更改后的地点、封面和暗号。严格后台和综合项目验收继续沿用下列验收报告，本次未重跑。
- 上一签名版的六问未整体验收通过。第 1–3 问的 `get_agent_activity`、`read_session_history` 和 `get_task_usage` 均定位到同一个测试原生回合（`01a25bdc-8341…`）。原文是两个测试文件的行数和 `SPRUCE-BEACON-A7`，与原生 rollout 一致；摘录已获一次批准，模型回复包含原文，但文字又询问是否分享。第 6 问正确报告北京时间 01:31:47 到 01:32:04，耗时 17 秒，查询时结束约 11 小时 55 分钟，同时在可见回答中复述了历史工具片段和模型标记。
- 第 4、5 问命中桌面操作分类器中宽泛的「输入」匹配，请求被隔离为单条用户消息。尝试的 `get_windows` 均被拦截。对照查询明确提及刚刚查询的 Codex 回合和 Token 后，`get_task_usage` 再次返回同一回合，真实回复与原生累计计数一致：总量 37,876、缓存输入 30,464、占输入 80.64%、总量扣除缓存后 7,412。指定测试会话的原生记录始终只有一个执行回合。此次复验只更新记录，业务源码和签名包继续对应 `ec0d9c6b`，App 进程未重启。

## 聊天上下文与任务用量

- 从 `3e3e899d` 接续。旧上下文构建整轮过滤带工具的问答，任务意图路径也清空普通历史。对用户原聊天做脱敏重放时，两条追问在旧版均只保留当前用户句；新版分别保留两条用户消息和一条助手回复、三条用户消息和两条助手回复。历史事实进入模型上下文，执行仍以当前请求、工具范围和现有批准为准。
- 当前分支的近期问答按原顺序保留。相同聊天的后台回执以任务身份及已观察状态进入历史上下文。超出预算时保留近期完整轮次，并从早期内容选出少量相关摘录。普通请求约有 24,000 个估计 Token 的聊天预算，任务规划约 5,000。Computer Use 原始内容和外部 Agent 报告沿用现有隐私限制。新发的工具调用和结果继续按 ID 配对。
- 新只读工具 `get_task_usage` 连接任务账本、当前会话状态、原生回合和 Telemetry。可查当前、最近、指定回合、会话、项目和时间范围。优先归集原生回合标识。时间窗或明显空档仅在归属充分时支持估算。并发或缺失证据时保留未知。中心模型和下属 Agent 分开统计。额度关联及固定公开 API 费率口径见 [Character Telemetry](docs/project/character-telemetry.md)。
- 83 项定向测试通过，涵盖客户端请求结构、带工具问答的后继上下文、单轮归属、空档估算、并发和批准。以原问题的查询时间重放正式 Telemetry，找到 72 条同一原生回合的用量记录。实际 Studio 新建了验收聊天，默认 `deepseek-chat` 的首次提交停在 macOS 钥匙串读取，结构审计未捕获该次实际请求。已恢复到正常的签名启动模式。

## Intelligence Final · 严格后台与项目级验收

- 从 `feature/character-intelligence-v1` 的 `2f1c8c41` 接续。设置默认严格后台，另有后台优先（在确认卡明确同意切换）与已授权前台协助。执行前重新检查偏好，原生后台路径不可用时不会回退到前台。前台协助检测到焦点变化就中止交互，恢复时也检查当前应用。约束适用于 Character OS，实际项目指令要求下属 Agent 用无界面工具，并在功能检查不可用时报告阻塞。
- Codex 已有精确桌面会话可后台排队。存在共享 App Server 控制套接字时可在同一次队列调用尝试原生恢复。冷会话的启动仍需要原生回合证据，可能需用户通过「查看会话」主动打开。已移除发送后的自动深链，重复投递受原有批准账本约束。Antigravity Desktop 支持后台读取部分状态、配置和报告，投递仍需要获批前台操作，整轮原生终态仍未知。
- Chat Studio 回执和 Workspace 任务提供精确会话入口。记录投递方式、原生启动证据、队列等待、前台批准和手动请求，焦点、Space 和鼠标无法观测时保留未知。实机尝试发现验收消息落在原聊天；保留历史并补上 Studio 提交与会话身份一致性检查。
- 本轮 369 项定向测试通过。正式 Chat Studio 用默认 `deepseek-chat` 接受一次隔离项目需求，应用因无可核实的专用会话停在准备阶段，批准、投递及成果均为零。第一代本地 Intelligence 的综合交付门槛仍待验证。环境、各客户端支持范围和受控证据见 [Intelligence Final 验收报告](docs/project/intelligence-final-acceptance.md)。

## Intelligence 6.8 · 持久项目与主动协调

- 从 `feature/character-intelligence-v1` 的 `a3660b12` 接续。项目阶段沿用 Task Store、Pending Plan 和 Runtime。新聊天可以按目标 ID 或交付物目录定位原项目，继承原始目标、验收条件与已核验文件。迭代使用新确认卡绑定当前 Git 状态和修改范围。暂停、恢复与额度等待均受有效批准和预算约束。主动回执记录关键进展、等待及阻塞原因。
- 用户明确授权等待后，项目可跨额度窗口和应用重启继续。恢复时核对工作树、项目身份、额度与会话，已认领的投递不重发。状态不明的旧写入仍会阻挡有冲突的新写入。Antigravity 截断回执通过原生输入身份、会话、投递确认、时间和挑战码关联。功能复核受工具限制时保留成果，只能改派给范围内具有验证能力证据的会话。Codex 保留原生队列及精确会话唤起；队列二进制缺失时沿用既有验证投递入口。
- 6.7「今日清单」仍保留为自动验收受阻。独立 Chrome 检查通过，Antigravity 原生整轮终态仍未知。6.8 的真实续接预览暴露了长交付目录名被落入普通聊天的问题。修复后用原句和真实任务账本、真实 Git 目录重放准备步骤，验证匹配原项目、继承两个交付文件及浏览器功能核验条件，并生成只读待批范围。会话候选由受控输入提供，未调用模型、授权或派单。6.8 的跨重启、额度恢复、去重及替代复核由受控用例验证，综合项目验收仍待进行。
- Workspace 的折叠入口展开为四个额度池及短、周两列，详情展示完整、剩余、已用容量，原始及新增工作 Token、分类用量、API 等效价值、区间和样本。先前已实机目视检查深浅两种模式，系统外观恢复自动。默认 `deepseek-chat` 的真实 `query_quota_intelligence` 调用记录了 Codex 五小时窗 37 个有效样本。GPT‑6.2 Sol / high / standard 分组用 21 条区间、7 个独立窗口，完整容量约 1.02 亿原始 Token，固定费率约 US$0.154／百分点、US$15.40／完整五小时窗。Codex 周窗和 Antigravity 缺少有效容量样本，跨厂商配对和订阅排名均保留未知。固定费率及长期比较口径见 [Character Telemetry](docs/project/character-telemetry.md#quota-intelligence)。
- 上一轮 68 项定向测试通过。本次 4 项项目管理定向测试通过，包括新增的长目录名回归。正式包使用原有 `Character OS Local Development` 证书，指定签名要求一致，4 个 Helper 校验通过，健康端点 HTTP 200。最终 CDHash 为 `b1c778b4abcbb610864dc62d2834452966514c62`。17 个业务文件与安装版逐字节一致，部署前的 14,000 条用量和 6,936 条生成记录逐条保留。产品边界和持续阶段定义见 [产品路线](docs/project/character-os-roadmap.md)。

## Telemetry v2 · Quota Intelligence

- 从 `feature/character-intelligence-v1` 的 `08cc8a58` 继续。沿用 Telemetry SQLite、Task Store、额度刷新和决策工具。Chat Studio 的 `query_quota_intelligence` 可按额度池、窗口、负载和时间段查询。Workspace 额度区增加默认折叠的分析，显示样本、估计和可信度。项目协调按既有刷新节奏读取额度，把可得的容量及同类任务消耗范围提供给规划。原生可用性、用户指定模型和授权预算继续决定执行范围。
- 12 月 9 日 18:24（上海）从安装版数据库只读核对。Codex 五小时窗有 **3,765 条额度读数、34 条有效区间**。其中 GPT‑6.2 Sol / high / standard 的主样本组有 **18 条区间、6 个独立窗口**。每 1 个百分点约对应 **110 万原始 Token**（58.5 万–137 万）和 **9,090 新增工作 Token**（7,570–11,400）。完整窗口约 **1.10 亿原始 Token**（5,850 万–1.37 亿），当时剩余 49%，约 **5,390 万**（2,870 万–6,710 万）。可信度有限，取决于高缓存负载。固定 API 参考约 **0.156 USD / 百分点**，仅计算已分类的 Token。当前可比任务样本不足以换算任务数或拟合订阅权重。
- Codex 周窗有 **3,765 条历史额度读数、0 条有效校准区间**。agy 1.5.18 的原生只读命令实测返回 Gemini、Claude/GPT 两组的五小时及周窗，正式进程已写入新快照。四个窗口的有效归因样本均为 **0**。Desktop/IDE 仍缺少和 CLI 配对的账号证据，Gemini Chat 仍缺少同范围的原生 Token。没有足够的可比独立窗口判断长期变化。7、30 或 90 天比较和固定历史区间由受控样本验证，额外需要相同账号、窗口、模型、档位及相近缓存和上下文组合下的自然使用。
- 四个指定核心参考仓库已核对实际源码和许可证。统计方法独立实现，未引入第三方模块。固定版本、统计口径和取舍见 [Character Telemetry](docs/project/character-telemetry.md#quota-intelligence)。常规采集沿用现有频率，首次迁移读一次可用的本地 rollout，常态只增加 SQLite 记录、查询与每小时本地维护。Chat Studio 查询使用现有工具调用。采样没有新增模型或外部 Agent 请求。
- 7 项新增受控用例和 107 项相关既有测试通过。全量测试的失败名称在 `08cc8a58` 基线复现。稳定签名版使用 `Character OS Local Development`，designated requirement 一致，四个 Helper 核验通过。初次 LaunchServices 打开返回 `-600`，重新启动同一个已签名包成功，健康接口 HTTP 200。安装包内 25 个本轮业务文件逐字节一致，部署前 13,692 条用量和 6,685 条生成记录逐条保留。工具调用用受控响应验证，未向真实模型额外发起此类查询。
- 6.7 的既有结论继续有效。项目级跨 Agent 交接及独立 Chrome 检查通过。系统自动验收仍停在原有阻塞记录，Antigravity 原生整轮终态仍未知。本轮仅改额度观测、分析与其决策接线。

## Intelligence 6.7 · 项目级自主协调补充

- 基线为本地与远端一致的 `a9a3ee5b`。中断前的签名包与其 15 个涉及源码逐字节一致，已通过的 README 实机验收记录保留。
- 多交付物项目由原有 Runtime 调度，继续使用同一份 Task Store 与目标级批准。每轮从当前 Git checkpoint、确切文件、最新原生回合和获准共享的短报告生成指令。缺失成果可追加执行，复核问题需要能在当前文件中验证的证据。取消、授权到期、预算耗尽、投递不确定或证据不足会停止追加工作。
- 执行前刷新精确会话、模型额度池及有效窗口，复用 Decision Engine、Telemetry 和 Experience Learning。仅在批准过的会话及模型之间选择。额度耗尽时，若没有可用替代且已知各限制窗口会在授权期内重置，则保留目标及证据等待。精确额度、模型与档位仍由原生投递预检复核。
- 原聊天持久化交付报告，记录各轮贡献、核验文件、Git checkpoint、复核 Agent 实测、耗时及可得用量。中心模型按关键委托节点调用，额度等待和状态监督使用本地逻辑。中心请求发送范围在批准卡中展示，已发请求在结果不明时不自动重放。
- 当前单个目标最多六次委托、两个返工及三十分钟。文件范围最多八个精确路径，串行推进。自动写入使用已验证的 Codex 通道。Antigravity 的只读复核可凭当前挑战码、实际文件核验和关联回执结项，原生整轮状态仍标作未知；这类回执不能自动开启冲突写入。
- 正式小项目在一次批准后自动生成两轮指令，真实投递 Codex 与 Antigravity，各一次，零额外人工指令。Codex 产出的「今日清单」和使用说明通过隔离 Chrome 实测。Antigravity 完成静态检查，但其沙箱阻止实际浏览器验收。原始目标按授权期限停止，保留已交付的文件和真实工作证据。原生长指令日志截断引起的关联问题已修复，未重发任何外部任务。准确用量、隔离路径和回执详见验收报告。
- 最终包从原生第 12 回合恢复并去重写回一条阻塞回执。53 项定向测试通过。CDHash `ea48b86e670fe53ad1bc789f7e877ae574d5f215`，稳定本地签名及 4 个 Helper 核验通过，健康接口 HTTP 200，10 个改动的业务源码与安装包一致。

## Intelligence 6.7 · Autonomous Orchestration

在 `feature/character-intelligence-v1` 从 `3fb1363c` 继续。用户目标、原始聊天、精确会话与模型、工作区及文件范围、数据共享和时间预算都进入已有确认卡及任务账本。批准一次后可执行、复核、按已取得的具体问题返工，并把结果写回原聊天。

- **授权与恢复。** 每次实际投递在原账本内原子认领一个批准槽位。暂停、取消、撤销、失效及达到预算后禁止新增投递。重启会重新核实原回合，投递结果不明时停止重发。Workspace 可查看目标、步骤、证据和控制状态。
- **成果判断。** 本机核查项目身份、Git checkpoint、工作树范围和指定文件。复核报告必须匹配独立的回合挑战与约定字段。复核前后都检查文件，收到完整的只读 Antigravity 复核可以验收成果，Antigravity 整轮终态仍显示未知。若其指出问题，等待用户决定后续写入。外部 Agent 原有权限继续生效，本机核验也不能充当外部客户端的文件沙箱或限制已经运行的任务。
- **调度和成本。** 复用 Runtime 事件与 Decision Engine 的额度、能力和经验排序。默认最多 4 次委托、1 次返工及 15 分钟，同项目串行。后台等候、复核判断和结果汇报无需中心模型调用，初次 Chat Studio 规划沿用现有请求上限及遥测。
- **Codex 排队。** 原生队列确认与接手、启动、完成分别记录。已批准的目标在共享服务可用时使用原生 `queue --resume`。否则可向已核对的冷会话发一次后台打开请求，唤醒失败不会重新入队。
- **正式验收。** 最终目标只给出 README 质量和写入范围，用户批准一次，关闭 Chat Studio 后 Codex 自动执行及复核。两条原生输入各一次，历时 55 秒，零人工补充、零返工。系统核验 README 是唯一新发生变更的文件，并在原聊天写入最终结果和已核验文件入口。该验收使用同一 Codex 会话二次核对。首轮复核证据不足时如实暂停，第二轮在四次投递上限停止，暴露了旧报告被误认作当前交付物的问题。最终返工只接收能在授权文件中重新核实的摘录。实测结果、耗时和用量见验收报告。
- **剩余限制和部署。** 共享 Codex App Server 未开启，原生活跃回合的补充和中止仍待实机验证。真实自主闭环由 Codex 完成，Antigravity 只读证据结项与保留原生终态未知的规则通过受控测试。71 项定向测试通过。最终签名包 CDHash `e9d99565fe5b740617ad842456dab65e41054765`，沿用稳定本地签名，4 个 Helper 核验通过，健康接口 HTTP 200。

## Intelligence 6.6 · Agent Collaboration

在 `feature/character-intelligence-v1` 从 `1c8eeeda` 继续。沿用 Chat Studio、伴随聊天、Agent Registry、Pending Plan、Task Store、Runtime 和原聊天回执。

- **连续协作。** 同一聊天可用「问一下它」「让它继续」指向已记录的原生会话。只向模型提供有限任务身份和状态，旧指令与报告仍保留在本机。目的不唯一时要求明确目标。用户通过一张新卡批准新指令，原任务的投递与结果保持原样。
- **有限接续。** 一个计划最多四项串行投递，每步显示目标、模型、档位、写入范围及共享内容。批准和各步认领在同一账本，可按任务审查和去重。真实上一回合明确完成后才继续。可按范围传实际报告、Git 分支和提交。工作树变更支持单独在本地查看，内容归属保持未知。项目内冲突写入暂停，客户端自身权限继续生效。
- **客户端控制。** Codex 使用本机 App Server 的 `turn/steer` 和 `turn/interrupt`，要求共享服务和最新原生回合匹配。中止请求获确认与实际停止分别记录。投递排队、等待批准和停止监督分别显示。Antigravity 继续提供真实回复和模型证据，现有专用记录尚无可信终态。接到回复后需要完成证据的后续步骤进入暂停，用户可对同一真实报告另行授权。
- **成果。** 记录核验文件前后的身份，区分现有文件、新建或变更的文件及无法核验的路径。聊天可打开指定的已核验普通文件，打开时再次检查项目范围。原生报告中的来源、测试结果和交付陈述仍属于 Agent 自述。Computer Use 与联网能力按已观测回合提供证据，当前工具权限需要由下属会话核实。
- **正式验收已核实。** 使用现有 `deepseek-chat` 和隔离项目。Codex 的 README 检查实际只投递一次，初次排队后手动打开专用会话才观察到原生回合。联网查询的原生回合含 `webSearch`，实际回复自动回到聊天，引用 Git 官方文档。检查 TextEdit 的委托含原生 Computer Use 调用，最终报告显示输入后未保存，独立检查发现新建未保存文稿内恰有一个合成标记。通过聊天停掉一条旧验收任务的本地监督，外部状态仍为已回复。中止测试时 Codex 已完成，且本机无共享控制 socket，未实际插入或中止活动回合。
- **三轮会话复验。** README 初查、查询数据文件位置、提出 README 改进建议均各实际投递一次到同一个 Codex 专用会话，运行模型为 GPT-6-Luna／medium。两条追问从原聊天提交，其中最后一条只用「它」指代 Codex，用户无须再填写项目、原生会话或模型。原聊天收到对应的实际回执，追问没有重新读取历史报告。
- **文件和三步接续。** 一次批准计划 `45b6440b-4a05-4103-a3c0-9e1c392dd402`。Codex `6302a2e9-549c-4029-b2be-a2bc9fd45555` 用 GPT-6-Luna／medium 在独立 README 追加一行，生成 `collaboration-report-66.md`。系统核验报告路径和文件，从 Chat Studio 的专属按钮打开后，确认 VS Code 显示该报告。项目基线仍为 `c45050b`。Antigravity `efc24f16-eed6-4bbf-999b-0b5c331d741d` 用 Gemini 4 Hydrogen／low 收到确切上一报告和批准的 Git checkpoint，给出实际检查意见。原生投递各一次，原聊天自动收到一次检查回执。第三步因缺少 Antigravity 原生终态而暂停，未认领后续批准槽位，原生投递计数为零。
- **干预及取消。** 已从原聊天停掉新 Antigravity 子任务的本地监督，子任务仍显示 `reply_observed`。将另一张待批准卡取消后输入「确认」，没有重新打开卡片、没有认领，原生投递数为零。共享 Codex 服务未开启，真实活动回合的即时补充和中止仍待实机验收。当前活跃会话如无法核实可接收新任务，交由用户选择等待、原生干预或另一个经批准的目标。
- **Antigravity 原生调查。** 桌面会话摘要数据库可按已定位的会话 ID 读取唯一工作区 URI，并在可观察时核对项目 ID。用此修复冷会话的工作区路径缺失。两个验收会话摘要显示 idle，原生 transcript 记录用户输入和已结束的模型步骤，仍缺少与当前用户回合绑定的完成或停止事件。
- **部署及回归。** 67 项定向测试通过。正式验收发现的路径定位、只读历史回执锁住写入、旧报告指令干扰追问及 Codex 过时运行标记均有定向修复。最终安装包 CDHash `904ea9cd858d3647c7da51e6a13656aa76c4f25c`，沿用 `Character OS Local Development`，designated requirement 一致，4 个 Helper 签名核验通过，健康接口 HTTP 200。安装包内 16 个本轮变更业务文件与工作区逐字节一致。

## 2026-12-07 · Intelligence 6.5 · Agent Coordination Stabilization

从实际 `19726be0` 继续 `feature/character-intelligence-v1`。产品路线明确为 Agent of Agents，复杂执行由成熟下属 Agent 完成。保留聊天、工作台、设置、桌宠、轻量本机工具与 Intelligence 6.1–6.4。

- **批准与消费。** 老版异常记录确实到达共享确认处理器，并且没有对应的自然语言确认消息。卡片与执行回执之间相隔数秒，验收端在回执之后才记录按钮未找到。历史日志没有发起窗口、事件类型或批准版本，无法证明是用户操作、验收输入还是窗口竞争所致。旧界面允许焦点落在确认按钮时由 Return 激活，也接受文档生成的合成点击。新版本拒绝这两条路径。主进程绑定实际窗口、所属分支、原始消息和卡片版本。在原任务账本记录点击或文字确认，并用同一次持久化写入认领消耗与任务 ID。修改后的输入有独立批准版本。重放、无证据旧接续和断电后不明投递均不会自动重发。
- **意图和接续。** 统一当前目标路由。简短报告查询保留本地路径，追加接续和记忆更正首先进入相应工具。追加接续使用只读核对及准确后续计划工具，隔绝可能提前终止计划的经验查询。接续绑定精确来源、目标、完成条件和数据范围，停止监督会撤销尚未发生的自动发送。实际回复经范围校验再作为引用资料传递，清理已识别的原文占位符。
- **模型和终态。** Codex 选择模型后会保留推理档位弹层，折叠按钮只在那里恢复。改为先读取展开状态，再在发送前复验项目、会话、前台焦点、模型和档位。核对已知模型的额度池，额度耗尽或选择不匹配时暂停投递，未知额度单独记录。首次部署还发现 Codex 当前空输入提示可作为 AX 文本返回，补修需区分可发送草稿，再通过测试。Antigravity 原生 transcript 的 `DONE` 对应模型步骤。独立验收的两个 transcript 没有足以绑定用户回合完成的终态，旧会话级 Stop 推断已移除，继续保留真实回复及完成未知。
- **Memory 和回执。** 同一事务更新正文、当前版本、检索索引和历史修订。常规记忆的旧摘要、实体和标签随原正文失效，经验卡的结构化路由范围保留。聊天回执继续按任务与事件去重，聊天关闭期间仍写原记录。系统通知诊断区分跳过、提交到 Electron 和系统 show 回调，用户是否看到横幅需要独立观察。
- **正式回归。** 现有 `deepseek-chat` 检查实际运行应用。对合成点击及焦点上的 Return，计划和原生投递数均未变化。单次真实点击的任务 `729facdd-a0ba-4724-ba23-1a7d73db7495` 在关闭聊天时完成，原生日志仅有一笔输入，回合记录 `gpt-6-luna`／`medium`，原聊天自动出现一次对应回复。关闭前后计划 ID 一致，拒绝后的文字「确认」不会续用旧授权。合成记忆从 v1 更正到 v2，新聊天实际调用 `get_memory` 后只有更新后的颜色，未检索到旧值。80 项协调定向测试和 271 项原功能回归通过。
- **真实接续。** 给已完成 Codex 任务追加 Antigravity 检查。源指令未重发，子任务 `d8bc5277-b75f-483b-980c-09ba71b3ef72` 的实际回复自动回到原聊天。早期接续规划曾额外询问报告分享，已取消该分享并收窄最终构建的工具范围。该接续卡记录了指针激活，验收记录无法独立核实该次激活的发起者。另一个正式 README 双步计划只批准一次。Codex `95a85ca0-5bca-4da0-90f6-2ebf06e5ef00` 明确完成后，把真实原文传给 Antigravity `a73ed8f2-55c9-4ba2-98ec-8f9857d21a97`，无残留占位符，同一授权认领两步。两个真实回合各一条指令，Antigravity 回复在原聊天出现一次，完成状态未知。隔离项目仍只保留上轮的 README 改动。合成记忆已从工作台删除并复查。
- **可复用边界。** 后续协作可直接复用精确会话定位、持久化批准及投递认领、原生回合证据、有限范围接续和后台回执。最终包复验「追加一个只读检查方案」，只生成一张对应任务的卡，没有提前请求读取报告正文。文字取消绑定该卡，未投递。系统受信指针事件可能来自桌面辅助功能或物理输入，应用无法单独给出物理点击证明。新目录仍可能需要在原生客户端注册。macOS 回调可复查，横幅显示未得到独立证实。
- **部署。** 初次部署与正式验收后的必要补修沿用 `Character OS Local Development`。最终 CDHash `11adce6af363e6e328658a4a4b74b89c7742f3ed`，designated requirement 一致，4 个 Helper 通过签名校验，本地健康接口 HTTP 200。逐字节比对 22 个变更业务源码通过。

## 2026-12-05 · Intelligence 6.4 · Experience Learning v1

从实际 `3dd2289e` 继续 `feature/character-intelligence-v1`。Character Intelligence 的四个子阶段已实现。

- **证据。** 沿用任务账本保存用户授权、实际客户端状态、已核对的原生会话与回合、决策依据、原报告和用户反馈。经验卡只存汇总及追溯引用，默认仅本地。可得到的原生模型、档位、时间和 Token 分别标注来源。Codex 无确切每回合 Token 时保留未知，Antigravity 的 transcript 计数只代表可见模型步骤。仅收到回复、状态未知、取消或未核实完成的记录不会被统计为成功。技术故障与用户质量评价分开。
- **巩固与路由。** Memory 的 Experience 分类保存 Agent、模型、规划和错误原因聚合，支持明确确认的偏好、工作流、规划及恢复策略。聚合使用同类的不同原生回合，90 天滚动窗口，过时汇总归档。至少三条已评价证据才可能改变排序；用户显式策略按任务类型、客户端和可选模型或额度池生效。已有目录可核实的模型及档位才能作为额外候选。显式选择、原有资格、额度、授权和预算仍由 Decision Engine 与执行器约束。
- **控制。** 单次任务评价、原因改正和返工信息绑定确切任务。聊天可用本地工具查看经验或决策采用的经验 ID。编辑、固定、归档、重新启用或删除走原 Memory 记录；归档和删除即时退出排序。现有 Workspace 明细展示来源。经验统计与本地读取、排序没有新增后台模型请求，当前不提供可选模型总结。
- **通知。** 只在真实任务状态跃迁时发布相应系统提示。给已完成来源任务追加接续只修改元数据时不再发布旧完成通知。聊天回执去重沿用原路径。
- **验证。** 76 项定向测试通过，覆盖同回合去重、未知与取消状态、隐私范围、用户纠正、禁用删除、显式模型选择及重启持久化。初次部署后，正式验收发现策略的同值范围字段会被 Memory 去重合并，经验确认卡请求也可能误入 Computer Use。补修后再次执行 `npm run deploy:mac`。最终沿用 `Character OS Local Development` 身份，designated requirement 一致，CDHash `21af9928c2fc86d8cb22b2e2e5c2f04f6d680920`。主程序及 4 个 Helper 签名校验通过，健康接口 HTTP 200。
- **实机。** 用正式 Chat Studio 的现有 `deepseek-chat` 配置批准一次无副作用的 Codex 投递。原生回合完成，实际报告和合成标记精确匹配，并读取到真实回合模型。生成 3 条只存本机的经验记录。质量初始为未知，用户确认的评价仅写入该任务。下一次推荐读到两条相关经验并记录了依据，单条已评价样本的排序权重为零。重启后同一批经验 ID 和反馈仍可读取，任务经验查询未带出报告正文。最终安装包与 15 个变更业务源码逐字节一致。
- **路由对照。** 在正式 Chat Studio 批准一条同类任务优先 Antigravity 的临时验收策略。推荐从 Codex 切换到 Antigravity，决策记录包含该经验及权重。显式指定的 Codex 模型保留。通过绑定记录的确认卡删除验收策略后，推荐回到 Codex，决策记录不再引用该策略。路由对照只查询真实可用候选，实际 Agent 投递总计一次。
- **范围。** 自动采集从允许 Memory 的新委托开始，未批量转化旧聊天和任务。旧任务可通过显式反馈纳入，仍要求可核实的证据。汇总只反映近期已观测任务与明确用户评价，缺少原生模型或可归因用量时显示未知。

## 2026-12-05 · Intelligence 6.3 · Decision Engine v1

从实际 `a666f62e` 继续 `feature/character-intelligence-v1`。决策工具复用 ChatService 的结构化确认、Orchestrator 的精确目标投递和 Runtime 的监督及接续。决策与偏好保存在原任务账本中。

- **上下文与路由。** 按需读取原生会话、模型目录、推理档位、可核实的额度窗口、近期遥测、任务阶段，以及唯一对应项目的 Git 分支和提交。当前 Character 模型独立标注。长期记忆遵循已有隐私设置，只检索当前目标相关条目。路由支持均衡、质量偏好、低消耗偏好、尽早重置和延续会话。显式指定的客户端、模型及档位保持约束。实测延迟仅在相同测量口径和足够样本时辅助排序，能力及低成本偏好单独标为用户声明。
- **计划与授权。** 提案记录目标、候选及选择依据、具体可执行步骤、成功条件、来源和资源限制。一次批准一项明确投递。新接续绑定已投递任务 ID、精确目标、成功条件以及是否共享源回复。只有真实终态完成且具有符合条件的报告才投递，保留原指令。运行时全局暂停和授权撤销会拦住尚未认领的接续。
- **动态调整与成本。** 对失败、额度耗尽、客户端不可用及成功条件不满足给出有来源的状态。未知、待批准和仅有回复的任务暂停推进。可由用户发起最多两次重新规划，每次重新批准。默认每次决策至多五轮模型请求，每轮输出上限 1,800 token，并用累计输入估计限制上下文。状态观察、自动接续及证据判断消耗零后台模型请求。
- **限制。** 第一版可执行计划以单次委托或绑定已有任务的单步接续为单位。任意多步骤 DAG 与自动 LLM 重新规划未纳入。Antigravity 的实际回复与明确完成继续分开。外部 Agent 自身 token 消耗由客户端和订阅管理。
- **验证。** 53 项定向测试通过。正式验收发现会话工具列表缺项、规划预算估算过紧及显式计划请求可能退化为文本回答，补修后重新签名部署。最终 designated requirement 一致，4 个 Helper 通过，CDHash `9e9a464db0d7b4103891cba8d0a9f7bd79918f1d`，健康接口 HTTP 200。安装包与 10 个变更业务文件逐字节一致。
- **正式 Chat Studio。** 现有 DeepSeek 配置读取两套真实客户端、模型及额度证据，选出 Codex 并存下依据。按目标和已验证测试会话范围生成了一步可批准计划，Codex 实际只投递一次，回合完成，合成标记精确匹配并自动回到原聊天。普通多轮、只读 Memory 汇总和 TextEdit 基础查询在同一验收聊天中通过。指定模型保留在待批准计划，取消后的投递数为零。全局暂停时新批准的已投递任务接续未发送，撤销授权后恢复 Runtime 仍无投递。模拟确认了额度耗尽、失败、未知状态、成功标记不匹配和最多两次重新批准的重规划。已投递任务追加接续实机通过：一个来源不满足标记时暂停；一个 Antigravity 目标有未终结旧委托而拒绝投递；换用无未终结委托的验收会话后，既有 Codex 来源原指令保持不变，关联的 Antigravity 子任务实际投递并返回精确回复，回执写在批准聊天。Antigravity 只观测到回复。补挂旧任务时，Runtime 的系统通知可能再次提示该来源的既有完成状态；聊天新回执仍按照任务 ID 去重。

## 2026-12-05 · Intelligence 6.2 · Character Runtime v1

从 `f32d0942` 继续 `feature/character-intelligence-v1`。Runtime 在主进程拥有一个唤醒定时器，任务、授权、执行记录和全局暂停都延用 `chat/delegations.json`，旧委托记录沿原格式读取。

- **任务。** 支持绝对时间、相对延迟、按 IANA 时区的每日计划、固定间隔、真实额度窗口重置前提醒、依赖明确完成的本地任务及精确会话的当前或下一回合只读监督。后台动作是本机通知或基于现有会话快照的工作概况。跨 Agent 自动投递沿用已经批准的接续计划及严格终态条件。
- **恢复。** 启动或唤醒重算到期任务。错过的周期合并执行一次，夏令时缺失时间跳过当天、重复时刻只执行一次。聊天窗关闭不影响 Runtime。运行中崩溃且通知结果不明的记录转为未知，既有 Agent 回合继续按原身份读取。主动监督读数有并发和超时限制；自动观察近期委托时保留既有 24 小时窗口。
- **权限与成本。** 创建、修改、暂停、恢复、取消及静默设置由共享 Pending Plan 确认。修改使用记录版本防止旧批准生效。默认本地授权 30 天、最多 180 次运行，可缩小范围或撤销。最多 64 个开放日程，本地判断和报告消耗零后台 LLM 请求及 token。静默时段、DND、频率限制或通知权限可能抑制系统提示，原聊天仍保留本地记录。
- **界面。** Workspace 原任务区增加全局暂停、定时状态、单项控制和展开执行明细。Chat Studio 与桌宠聊天共用既有回执。系统通知不唤起或聚焦窗口。临时聊天仍遵循不落盘策略。
- **验证。** 45 项定向测试通过。执行一次 `npm run deploy:mac`，designated requirement 一致，4 个 Helper 验证通过，CDHash `675bbed1dbeedc890c000c5717b65636a4e0edb0`，健康接口 HTTP 200。安装包与 8 个变更业务源码逐字节一致。
- **实机。** 用现有 `deepseek-chat` 在正式 Chat Studio 创建并批准短延迟提醒。关闭聊天后 macOS 回报通知已显示，原聊天回执一次。另一项提醒保存后重启，执行及回执均一次。正式 Codex 回合完成并返回合成标记，Runtime 自动回写匹配回复。Workspace 全局暂停、单任务暂停、取消和恢复全局均成功，取消任务事件数为零。真实 Codex 短窗口条件写入了准确的重置前触发时间，窗口超出 180 分钟允许的提前量，测试提醒已取消，到点触发与去重由模拟时钟覆盖。
- **限制。** 新增日程的自动动作限本机提醒和只读工作报告。跨 Agent 接续继续由最初批准的两步委托提供，Runtime v1 不向已投递的任务补挂新自动投递权限。终态未知的 Antigravity 回复保持未知完成状态。物理休眠补执行由模拟时钟覆盖。

## 2026-12-05 · Chat Context 与 Agent Execution 稳定化

从 `7d80a86d` 继续 `feature/character-intelligence-v1`。

- **根因。** 对原对话结构运行旧过滤器，「你怎么没回答我」和「确认」前紧邻的助手消息都被移除，较早的 TextEdit 相关普通轮次仍然保留，两个真实回复也都提到了 TextEdit。第二个场景只有文字确认，未产生真实发送工具或待确认记录。旧 Task Store 的 22 条记录均没有聊天归属，监督通知只刷新现有工具进度。正式验收进一步发现，监督调度从按写入顺序返回的待处理任务里取首条。六天前尚无终态的 Antigravity 记录排在最新 Codex 任务前，令 24 小时门槛直接跳过整个定时器。修复后按近期任务独立调度，老记录仍可查。
- **上下文。** 两个聊天入口使用同一组装器，以用户消息与对应助手回复为单位处理历史。普通多轮保留，历史执行与后台报告不会作为请求指令回放。新任务使用隔离执行上下文，短确认和可关联的任务追问走本地分支。脱敏请求审计只记录角色序列、末尾角色、当前消息匹配和工具调用配对。
- **确认。** 真实委托工具生成计划，绑定计划、聊天分支、原始用户消息、批准目标、指令、接续和范围。卡片或唯一计划的短确认通过同一处理器消费计划，之后直接投递。计划有效期 15 分钟，已取消、已消费和已过期的计划不可复用。
- **反馈。** 任务账本携带聊天来源。主进程将观察到的状态、回复和接续事件按任务 ID 与内容去重，保存到原对话并同步两个窗口。旧任务仅通过唯一原对话里的确切任务 ID 回填。接续仅在第一步明确完成且得到实际回复之后执行。经确认授权的文本续接只传该次回复，限制为 12,000 字符，命中常见凭据格式时暂停。
- **构建。** 38 项定向测试通过。正式验收发现旧记录饿死定时器及普通上下文被误判为任务追问后，补修并重新执行签名部署。最终 designated requirement 一致，4 个 Helper 通过，CDHash `616fc9c3f0d6c43f07c3b863bce68bfd7058fef4`，健康接口 HTTP 200，10 个已安装业务源码与工作区一致。
- **正式验收。** 用原有 `deepseek-chat` 配置在正式 Chat Studio 的同一测试聊天完成真实 Codex 投递。修复调度后，已完成的原 Codex 回复自动补回且账本仍只有一条原任务，追问比对到精确回复。最终再次按 TextEdit 只读查询、指定 Codex 投递、无新消息等待、结果追问的顺序实测，自动回执只对应一笔投递，追问返回该回合回复。跨 Agent 计划一次点击批准，Codex 明确完成后，核对 Antigravity 实际收到的指令包含完整、正确的本次 Codex 回复，Antigravity 的实际润色回复自动回到原聊天，状态为「已收到回复，完成状态未知」。另一个指定 Codex 计划输入「确认」后只投递一次。取消一项待确认计划后输入「确认」，本地提示无有效计划，账本无投递。关闭 Studio 期间实际回复写入原聊天，重新打开后桌宠、Studio 与历史文件各核对到同一消息 ID 一次。真实 DeepSeek 普通多轮保留了相邻问答，遥测汇总和 TextEdit 只读进程查询均通过正式工具。远程记忆检索、隔离及提取由定向回归覆盖，实机验收聊天禁用记忆写入。脱敏实机记录确认当前用户消息匹配，工具调用与结果逐个配对。

## 2026-12-05 · Character Intelligence 6.1 · Agent Orchestrator v2

从实际 HEAD `50f4668d` 建立 `feature/character-intelligence-v1`。沿用桌宠聊天和 Chat Studio 的确认、Agent Registry、原生投递、Task Store、Quota 和 Workspace。

- **双向通信。** 保留客户端、项目、会话和模型档位查询、按会话投递及注册项目内的新建会话。投递前记录已存在的回合 ID 和已知会话 ID，投递后通过精确会话、时间和指令关联新回合。Codex 使用 App Server 回合及同一回合的本机 rollout 终态证据。Antigravity 使用本地 transcript 和已知 hook 证据，单独显示「已收到回复」。额度与失败只报告明确的客户端证据。
- **实机。** Codex 向同一个已核实的历史测试会话发送两条不同的只读测试指令。App Server 最终读回两个不同的新 turn、两条精确回复及 `completed`。轮询初期的 `interrupted` 后来被改写为完成，因此无对应 rollout 终态事件时先显示未知。Antigravity 第一轮因应用无法前置而在输入前中止，前置后在已核实的空草稿中提交一条测试指令，从新会话的 step 0 读取精确回复。该次结果只有回复证据。实机检查使用真实适配器和本地数据源，没有通过正式 Chat Studio 对话同时操作两个客户端。
- **监督与接续。** 应用主进程按近期任务进行轻量观察，不调用 LLM 查询状态。Workspace 可以停止监督、查看完整本地工作报告及接续链接。Chat Studio 显示关联任务的当前状态。一个明确的跨客户端请求可在同一张确认卡预览两项任务。仅在同项目、第一项取得回复并明确完成后，接续才会带已批准的后续指令、项目路径、分支、Git 提交和完成状态发送。接续占用先写入 Task Store，结果不明时保留记录以避免重投。源报告全文不参与自动接续。
- **授权与验证。** 每个聊天请求最多弹一次委托确认，明确目标锁定在确认范围内。聊天停止会传到尚在等待的投递和原生操作。停止监督会阻止尚未开始的自动接续，客户端中的任务仍使用客户端的独立停止能力。定向测试覆盖拒绝、跨客户端确认隔离、并发接续去重、监督停止、旧回合过滤及 Codex 暂态。跨客户端授权接续只在替身上验证。Antigravity 新注册项目内建会话、额度耗尽、补充输入和正式窗口里的完整接续尚未实机验证。Antigravity 无可靠终态时保留回复状态。
- **部署。** 34 项定向测试通过。一次 `npm run deploy:mac` 成功，沿用 Character OS Local Development，designated requirement 一致，4 个 Helper 验证通过，CDHash `0ea5fddbb9e537a976da0e4ba695e512e5f5142b`，健康接口 HTTP 200。安装包 16 个变更源码与工作区逐字节一致。

## 2026-12-05 · Computer Use 稳定化与范围收缩

- 当前分支 \`feature/character-computer-use-v2\`，本轮实际起点为 \`a0ff2f16\`。产品转向人格、长期记忆、目标理解、资源调度和跨 AI 生态的 Agent 协调。复杂 GUI 优先委托给具备所需能力的外部 Agent。待用户验收后继续 Character Intelligence。本轮没有开启 Character Intelligence 或 Agent Orchestrator v2 开发。
- 保留 macOS 运行中和前台应用、显示器和窗口列表、目标窗 AX 与单窗口截图、应用唤起、窗口切换、受控 AX 按钮、可验证正文输入、快捷键、滚动和非敏感系统状态。文件搜索、文件与目录打开继续走已有文件工具。Cua SDK 0.73.0 用于应用目录和 Bundle ID，签名进程内的现有原生 worker 负责对精确窗口和控件操作。删除 Calculator、TextEdit 和 QQ 的验收专用计划，以及通用旧执行回退。通用新建文稿复用目标进程真实的 New 菜单或打开面板的 New Document 按钮，并验证一个新窗口。截图需图像能力和单窗口授权。
- 旧路径删除了部分 Computer Use 回复，仍把对应用户目标带进新请求。旧操作因此在新的模型消息里表现为待处理用户指令；未匹配专用计划时还会暴露旧版桌面工具。新桌面回合只发送当前用户目标，模型只能使用当前回合的基础桌面工具，执行前按系统应用目录和原文核对目标，应用与窗口身份随任务销毁。普通聊天保留对话上下文，剔除已结束的工具请求和对应回复。模型 API 工具消息仍保持当前请求的 wire ID，界面确认使用每次独立的 ID。SSE 参数分片校验索引和 ID，停止会中断后续工具。
- 首次动作或受限 AX 共享确认会列出任务、应用、操作及数据与端点。批准后绑定进程及窗口，回合结束、拒绝、停止或 60 秒超时即失效。窗口截图按能力独立暴露，且限一次；受保护应用的私密内容、敏感页面和认证设置受到限制。System Settings 允许启动、合规窗口聚焦和显式选定的常规分类导航。Chat Studio 将桌面日志合并到可展开详情。
- Cua Driver 及 AX 移植为 MIT，附带的 UniFFI Node 运行时为 MPL-2.0。来源修订、版权和构建说明见 [第三方声明](src/computer-use/THIRD-PARTY-NOTICES.md)。

### 最终正式 Chat Studio 验收

同一个临时聊天使用原有 \`deepseek-chat\` 配置，遥测解析为 \`deepseek-flash\`。计时包含模型往返、实际工具和脚本操作授权卡的等待。

| 用例 | 模型请求 | 动作 / 观察 | 授权卡 | 耗时 | 结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| 运行中应用 | 2 | 0 / 1 | 0 | 10.26 秒 | 读取实时应用列表 |
| 打开 TextEdit | 2 | 1 / 0 | 1 | 1.04 秒 | 系统确认进程运行 |
| TextEdit 新建及输入 | 5 | 2 / 2 | 1 | 3.88 秒 | 新建后输入并精确读回 \`Hello, Character OS!\`，文稿未保存 |
| 计算器读数 | 4 | 1 / 2 | 1 | 1.84 秒 | AX 读回当前值 1，未执行按键 |
| 停止计算器任务 | 1 | 0 / 0 | 1 | 0.70 秒 | 授权卡阶段停止，随后提交过期批准没有执行 |
| QQ | 2 | 1 / 0 | 1 | 1.37 秒 | 只打开 QQ，无聊天读取和发送 |
| Finder | 2 | 1 / 0 | 1 | 0.91 秒 | 只打开 Finder |
| 拒绝 TextEdit 授权 | 1 | 0 / 0 | 1 | 0.58 秒 | 后续未执行 |
| 复杂工作流 | 0 | 0 / 0 | 0 | 0.01 秒 | 解释范围及可委托给具备能力的 Codex 环境 |

- 初次部署的 TextEdit 验收发现，原生层已验证新窗但聊天层丢弃该引用，模型重新枚举后耗尽预算。重新绑定实际新窗并缩小各轮工具列表后，在最终签名部署中用原来的自然语言请求复验通过。
- 本地脱敏检查覆盖最终验收的 25 个实际 API 请求。每个桌面请求只有一个真实用户消息，匹配最新目标，工具调用与结果 wire ID 全部对应。记录未包含 API Key、正文或原始桌面内容。同一聊天中停止计算器后，QQ 和 Finder 各只执行当前指定的打开动作。TextEdit 的原生 New 和 AX 写入路径未投递鼠标事件，打开应用可能切换前台。
- 实机 Agent Registry 已读取 Codex 和 Antigravity 状态，Telemetry 工作摘要成功调用。实机 Memory 汇总在临时聊天按既有规则被拒。81 项定向回归覆盖正常聊天 Memory、Telemetry、原生委托准备、确认和送达区分。未向 Codex 或 Antigravity 提交实际任务。未实机复验视觉模型、System Settings 分类导航、滚动、恢复窗口或输入到受保护应用。
- 最终签名部署为 \`673dc1041f87723433bd515a4d8f326567ea6f3c\`，designated requirement 一致，4 个 Helper 验证通过，启动健康检查 HTTP 200。已核对正式包内 11 个变更源码及已移除的旧引擎。聊天历史和模型文件哈希一致，电脑操作开关、Memory 人格/记忆/版本/执行记录条数一致，Telemetry 记录在原基线上随运行继续增长。

## 2026-12-04 · Computer Use v2

分支 `feature/character-computer-use-v2` 从 `0af00272` 建立，保留 Chat Studio 悬停快捷入口。Driver checkpoint 为 `5d122fc8`，执行引擎与聊天 checkpoint 为 `951ff6e7`。

### Driver 与根因

- 采用 **Cua Driver TypeScript SDK 0.73.0** 在签名后的 Electron 主进程内嵌入。SDK 负责计算器窗口、AX 控件令牌、后台点击和显示回读。macOS 原生路径负责绑定 TextEdit 新文稿、处理打开面板、编辑与窗口状态，以及 QQ 已选会话中的空草稿。QQ 采用 Cua AX 启用与等待策略的受限移植。HCU 提供批内复核和遇到不确定状态中止的设计参考。
- 本机同一计算器窗口，v1 发现加读树约 224 ms，Cua 窗口读树约 44–103 ms，25 个按钮带可执行令牌。两者都可读计算器。TextEdit 的 v1 可见窗口枚举漏过后台启动阶段，快捷键还要求窗口内已聚焦的 AX 控件。v2 可先按 AppKit 的原生「新建」菜单创建文稿，再保留并复核实际 AX 窗口身份。
- QQ 6.9.95 的同一测试窗口里，按 v1 深度和节点上限只走到带子节点的 AXWebArea，编辑器在第 16 层、第 529–544 个访问节点。直接读取焦点可识别 AXTextArea。空编辑器的 AX 值还有一个终止字符，旧判断会误报非空。v2 优先查已选窗口的当前编辑器，必要时只走角色和父节点，校验草稿值时只去掉这类末尾字符。测试未读取聊天正文，合成草稿已清除。
- Cua Driver 及移植部分为 MIT，随平台包分发的 UniFFI Node 运行时为 MPL-2.0。上游提交、版权声明、对应源码和构建说明见 [第三方声明](src/computer-use/THIRD-PARTY-NOTICES.md) 和 [Cua 原始依赖声明](src/computer-use/THIRD-PARTY-NOTICES.cua.md)。

### 任务、授权与模型

- 计算器、TextEdit、QQ 草稿使用独立任务 ID、最新用户目标、目标应用及进程窗口范围。每个任务只提交系统规划约束与本轮用户文字给模型，权限卡一次预览任务范围、本机执行及模型端点。桌面 AX 回读仅在本机执行。拒绝、用户接管或停止会拦住后续动作。默认预算为 40 个动作、55 次任务回读和 50 秒执行时间，授权等待单独计时。Chat Studio 显示可展开的实际动作记录。
- 正式 Chat Studio 保留现有 `deepseek-chat` 配置。第一次自动化因调试调用等待超时中止。在随后完成的 A–E 流程中，同一临时聊天的 5 个请求都收到供应商响应，遥测记录的实际模型为 `deepseek-flash`，约 503–807 ms。A、B、C 和拒绝用例使用经过原文校验的本地计划，停止用例的模型计划匹配。缺少当时各模型候选参数的记录，无法逐个细分差异。执行中停止和打开文件面板的补测各发出一次请求，均使用本地校验计划。原有文本模型配置足以运行这三个 AX 场景。

### 正式 Chat Studio 验收

以下时长包含模型规划和实际执行，授权等待单独计时。动作数包含应用准备。

| 用例 | 模型请求 | 动作 / 回读 | 时间 | 结果 |
| --- | ---: | ---: | ---: | --- |
| Calculator | 1 | 9 / 3 | 5.87 秒 | 先清零，按完七个键并从 AX 显示读回 8192 |
| TextEdit | 1 | 7 / 2 | 2.51 秒 | 新建未保存文稿，核对初始文字、全选、替换、最小化与恢复 |
| QQ | 1 | 2 / 1 | 0.79 秒 | 在已授权测试会话写入并回读 hello，草稿未发送，测试后清除 |
| 拒绝 / 授权时停止 | 各 1 | 各 0 / 0 | 0.81 / 0.50 秒 | 没有执行动作 |
| 执行中停止 | 1 | 2 / 2 | 1.64 秒 | 停在 2/20 个动作，稍后回读显示仍为 0 |
| TextEdit 打开文件面板 | 1 | 3 / 1 | 2.02 秒 | 在已确认存在打开文件面板时新建未保存文稿，回读 Modal recovery verified |

- A、B、C 运行在同一临时聊天中，使用三个新任务 ID，后续任务未继续前一个应用。计算器和普通 TextEdit 流程在后台完成。TextEdit 打开面板补测触发了短暂前台操作。QQ 验收预先将获准窗口置于前台，写入采用 AX。这些流程未通过全局鼠标输入执行。
- 345 项定向测试通过。任务范围、停止和私密内容隔离另外由测试覆盖。v2 独立引擎当前覆盖这三个工作流，其他应用走 v1 细粒度路径。未验证真实视觉模型、其他应用的同类工作流及 Windows。

### 部署与数据

一次 `npm run deploy:mac` 签名部署成功，原始 designated requirement 一致，4 个 Helper 校验通过，CDHash `786cbf2fe4fe32d11b476064be459fcc87c17682`，启动健康接口 HTTP 200。原辅助功能、屏幕录制仍可使用。安装包 15 个变更的源码和版权声明逐字节一致。聊天历史及模型配置校验值一致，4 条记忆相关记录、10,079 条使用记录和 4,537 条生成记录逐条保留。偏好 JSON 的整文件校验值有变化，两个电脑操作开关与部署前一致。功能分支等待用户体验验收。


## 2026-12-03 · 桌宠悬停快捷启动

- 悬停面板底部统一排列 Chat Studio、Codex、Antigravity 和工作台。保留四类额度、遥测与状态摘要。入口调用现有窗口 owner 或桌面客户端适配器。点击后先收起悬停面板，再唤起目标。桌宠原有单击和右键入口沿用原路由。
- 17 项定向测试通过。隔离 Electron 窗口使用已部署包里的悬停页和 IPC，四个按钮均由原生鼠标事件点击并成功进入相应回调。Codex `com.openai.codex` 和独立 Antigravity `com.google.antigravity` 通过正式适配器成功唤起。Chat Studio 和工作台使用隔离目标窗口核对路由。悬停窗口保持非焦点，点击后立即收起。完整的物理鼠标跨 Space 操作留待日常使用复验。
- 已执行一次 `npm run deploy:mac`，继续使用 `Character OS Local Development`。designated requirement 一致，4 个 Helper 校验通过，CDHash `17f2216d2974b226b77b68bfed13246e2add4d35`，健康接口 HTTP 200。

## 2026-12-03 · Computer Use v1

分支 `feature/character-computer-use-v1` 从 `e0146952` 建立。实现 checkpoint 为 `9343ef8b`、`c0f850a0` 和 `ef9ae037`。产品路线见 [Character OS 产品路线](docs/project/character-os-roadmap.md)。

- **能力**。桌宠聊天和 Chat Studio 共用 Computer Use Core。macOS 适配器按需枚举显示器、前台应用和可见窗口，查询位置与缩放，读取或筛选 Accessibility 树，操作控件，对目标窗口使用鼠标、键盘和纯文本剪贴板，按范围截取窗口、区域或显示器。打开文件与目录沿用文件工具，Codex 和 Antigravity 优先走原生 Agent 工具。返回结果区分已验证和待验证。
- **权限**。Settings → AI 编程工具 → 电脑操作默认关闭，可查看辅助功能和屏幕录制状态。读取界面、查看截图和可能产生副作用的操作通过聊天确认。可从任一聊天或 Settings 停止，也可在操作期间使用 ⌘⌥⇧Esc（快捷键可注册时）。每轮最多 12 步、2 分钟、2 张截图。应用或指针变化会在目标复核时中断可能冲突的输入。聊天历史只保留操作状态，桌面结果和对应回复仅在当前应用进程可见。
- **模型**。文本模型使用结构化 Accessibility 信息。截图需勾选模型配置的「模型支持图像输入」，远程端点还需打开「允许向远程模型发送截图」。每张截图的确认卡列出范围和目的端点。模型必须兼容 OpenAI 风格的工具调用和图像消息。localhost 按端点归类为回环连接，用户配置的网关是否继续转发由该网关决定。
- **实机**。使用签名的 Character OS 二进制、隔离 AppKit 窗口及本地 Mock SSE。实际核实前台应用和窗口枚举、目标 Accessibility 树、920×534 的 Retina 窗口截图。生产 ChatService 的拒绝、停止均未点击。批准动作在组合自动化中遇到前台切换和测试端点重用问题，未取得修复后整轮通过记录。使用现有激活路径修复后，独立实机验证了精确前台窗口、按钮计数从 0 到 1，以及键入并回读中英文。344 项定向测试及原 Chat Studio SSE 冒烟通过，覆盖原生 Agent、权限、历史隔离和图像消息。未实测真实远程视觉端点、多显示器、最小化窗口和每种快捷键。
- **部署**。已用 `npm run deploy:mac` 签名部署至 `/Applications/Character OS.app`，签名为 `Character OS Local Development`，designated requirement 一致，4 个 Helper 校验通过，CDHash `8f05b17446c00277c90ecdc3c93393a0a43c0302`，健康接口 HTTP 200。正式包中 20 个本轮变更的业务文件与代码一致。聊天、模型配置校验值一致，原有 4 条记忆相关记录、9,847 条用量和 4,288 条生成记录全部核对匹配。保留在功能分支，等待用户体验验收。

## 2026-12-03 · Chat Studio v1 交付

分支 `feature/character-chat-studio-v1`。接手时 HEAD 为 `6410fc3d`，工作区有 7 个待提交文件，涉及聊天和 Studio 界面收尾、Markdown 回归用例及本地部署。

- Chat Studio 与桌宠聊天共用 ChatService，支持跨窗口会话和流式同步、工具确认、停止生成、编辑分支、置顶和归档。Studio 可切换模型、查看当前会话的记忆来源、管理记忆，并提供与长期记忆隔离的临时聊天。
- 补齐 Markdown、原生 MathML、代码高亮与复制，以及 Studio 的消息操作和记忆入口。已有定向用例覆盖双窗口、消息回合、流式输出、模型和记忆隔离。本轮只检查 Git 差异、正式包内容与运行健康。
- 正式 `/Applications/Character OS.app` 中 17 个本分支变更的业务文件与交付版本逐字节一致，沿用 Antigravity 已部署的签名包。签名校验通过，Authority 为 `Character OS Local Development`，CDHash 为 `705c33f9b530c3da555f34bfb63287489230e5c5`，清理后重启健康接口 HTTP 200。
- 停止临时 Mock SSE 服务，确认端口 `18991` 无监听且验收驱动已退出。只删除绑定该端口的测试模型和带 `[CONFIRM-DEMO]` 标记的聊天。逐项核对其余 1 个模型和 14 个会话，保留一个来源未确认的空白会话。本轮没有找到可确认为 Chat Studio 验收产生的记忆，12 月 2 日的 Memory v1 记录及关联聊天保留。
- 正式 App 的交互体验、模型连接及完整实机流程由用户亲自验收。交付停在功能分支。

## 2026-12-03 · Chat Studio v1 最终验收

- 在 `bc0be716` 上完成剩余定向验收。12 项定向用例通过，另外单独复跑新增断言，确认历史搜索与切回原会话、错误会话 ID 无法停止生成、正确会话 ID 可停止且没有多发请求或重跑工具。双窗口的渲染状态、流式同步、编辑分支、模型档位、记忆隔离及原窗口生命周期使用模拟模型与窗口替身验证。
- 复用 Antigravity 的 Mock SSE 服务，通过生产流式客户端验证模型列表、工具确认取消、两轮请求计数、Markdown 样例流和中止。确认取消后执行次数为零。另用本机 Qwen 2.5 0.5B 跑一次真实请求，收到 `STUDIO-OK`，共 20 个文本片段。本轮真实请求覆盖模型流式链路，远程提供方及正式窗口内的完整交互留待人工。
- 复用原截图记录确认已有模型菜单及公式、代码、表格展示覆盖。Swift 驱动编译成功，原驱动只读枚举到 2 个可见窗口。物理输入法、触控板和正式 App 逐项交互留待用户。
- Mock 服务、Swift/Python 驱动、冒烟脚本与运行说明归档至 `test/dev/chat-studio/`。本轮两个临时服务均已停止，合成用例使用隔离数据，正式用户配置中未新增测试模型、聊天或记忆。业务文件未变更，沿用已签名正式 App，健康接口 HTTP 200。

## 2026-12-02 · Memory v1 功能分支验收

分支 `feature/character-memory-v1`。接手时工作区干净，HEAD 为 `be60bb0d`。核心修复在 `40a57ed2`，聊天标题随角色名称更新在 `acaa54b4`。

- 跨会话和模型共享本地 SQLite 人格与记忆。中文检索使用 FTS、中文切片、实体和有限的双语主题词，加上时间新鲜度、重要性、置信度和用户确认排序。浅层半衰期 7 天，深层 180 天。上下文按估算 Token 严格装入预算，默认 900、最多 8 条。
- 新安装及从未编辑过的初始设置默认仅用本地规则。只处理新完成回合，聊天回复落盘并发布后才启动提取。主动记忆、明确陈述、推测和删除抑制分开处理，同主题更新留存版本。自动巩固在启动后及常驻每 12 小时按条件归档、合并和提升层级。
- 混合提取按会话、模型和端点隔离缓存，仅发送用户片段。默认累计 3 个合格回合才尝试一次，每小时 2 次，失败也计入限制。已编辑配置沿用其保存的上限。本机生产巩固走确定性规则；可选的模型摘要器只在显式提供模型配置时运行。
- 修复全局关闭远程记忆时工具仍可读取、按 ID 改写仅本地项、远程工具回传旧修订、跨端点提取和新本地聊天历史被带到远端的问题。旧聊天记录没有来源标记，无法追溯判定。人格会随模型请求发送；直接在远程聊天输入的内容也属于该请求。
- 修复问题句误提取、推测覆盖明确陈述、第一条超预算、常驻时只巩固一次，以及 Workspace 刷新打断编辑。聊天显示保存的角色名。
- 66 项定向测试通过，覆盖 Memory、聊天、模型配置、Telemetry、额度和 Agent 工具。中文记忆页使用实际 HTML 和渲染脚本，配合内存 IPC 替身验证新增仅本地项、编辑中刷新、保存和二次确认删除。未运行完整 Electron GUI 套件。
- 真实模型使用本机已有的 Qwen 2.5 0.5B、生产流式客户端和隔离 SQLite，先在会话 A 自动提取偏好，再关闭重开库，在会话 B 正确答出「琥珀色」。最终复核共两次前台模型请求，四个流式文本片段，提取额外调用为零。测试库已清理，临时模型服务已关闭。

- 正式 App 已用 `npm run deploy:mac` 安装并重启。证书仍为 `Character OS Local Development`，designated requirement 一致，四个 Helper 校验通过，健康接口 HTTP 200。CDHash 为 `15c1fb29c5b2a706f5d40d443d3b084975344946`，安装包内本轮变更的 11 个源码文件与代码提交一致。
- 部署前的 9,240 条用量、3,645 条生成、13 个完整聊天会话及 1 条原有记忆在部署后全部核对匹配。正式 App 的 DeepSeek「测试连接」触发 macOS 钥匙串授权，等待用户操作；没有取得本轮远程模型响应。真实多工具联合调用以定向测试覆盖。等待人工验收，保留在功能分支。

## 2026-12-01 · 聊天中文候选窗专项

代码 checkpoint `22b2a814`，基线 `223f9564`。上一轮正式版在用户物理键盘验收中失败。专项目标是让真正的系统候选窗显示在聊天光标附近并处于当前可见 Space。

- **三个独立对照**：标准 BrowserWindow `87275` 的简体拼音候选窗 `87320` 在普通桌面 `1` 贴近输入位置且可见。`regular` 策略下，普通浮窗默认仍落在桌面 `1`。把浮窗 `87346` 单独加入全屏 `582` 并激活后，Chromium 取得输入上下文，候选窗 `87410` 仍只归属桌面 `1`。现有非激活面板 `87277` 在 ChatGPT 全屏 `495` 可见且拥有输入上下文，候选窗 `87292` 仍在桌面 `1`。单独激活应用仍出现同样的归属结果。隔离进程切换为 `accessory` 后，候选窗 `87414` 在全屏 `582` 可见，表明 `regular` 是本机的关键触发条件。
- **原生修复**：聊天仍复用一个窗口，保留 Workspace 的 `regular` 策略。真实组字时，确认聊天是当前键窗口且拥有 AppKit 输入上下文，然后在 `NSApp.windows` 中识别唯一、可见、未附着的 level 20 `NSPanel.ViewBridge.rendezvous` 候选窗。候选窗不在当前 Space 时，仅请求 WindowServer 加入当前用户 Space。AppKit 继续管理候选内容、位置和关闭。移除上一轮重复刷新光标坐标的分支。仅在组字期间短时等候系统通过 XPC 创建窗口，失焦、完成组字或收起立即取消。本机确认候选窗挂为子窗会影响候选窗关闭，因此采用仅加入 Space 的方式。
- **真实系统证据**：隔离 Electron 对照中，同类型候选窗 `87545` 加入全屏 `586` 后，WindowServer 记录 `on=true`，位置 `(1198, 267)`，在测试输入框下方。前台和活动 Space 保持原状。原生数字键 `1` 选出「你好」，随后候选窗消失。这是对照结果，正式聊天的紧凑、展开、切换全屏和物理选词仍需用户确认。系统缺少该原生类或 SkyLight 符号时，保留原生候选路径。未验证其他 macOS 版本和第三方输入法。
- 24 项窗口、聊天与三态面板定向测试通过。上游 Electron 的 `type: panel` 与 Chromium 文本客户端只解释键窗口和坐标查询，候选窗所在 Space 以本机 WindowServer 为准。[Electron 41 显示与聚焦源码](https://raw.githubusercontent.com/electron/electron/v41.10.4/shell/browser/native_window_mac.mm) · [Chromium 文本输入客户端](https://chromium.googlesource.com/experimental/chromium/src/+/HEAD/content/app_shim_remote_cocoa/render_widget_host_view_cocoa.mm)
- 正式 App 已通过 `npm run deploy:mac` 部署，CDHash `357857b3b0eb89c57c6e1ad71c45cd30079cc11f`。继续使用 `Character OS Local Development`，严格签名校验及四个 Helper 校验通过，designated requirement 一致，健康端点 HTTP 200。部署使用之前校验的本机 Electron 缓存，本次省去远程时间戳。数据库与用户配置沿用原目录。

## 2026-12-01 · macOS 原生焦点、输入法与悬浮

代码 checkpoint `7d6e2d84`、`b7a46bc1`，基线 `fa76fa2c`。

- **普通窗口**：正式 App 的 `Character OS-2026-12-01-174052.ips` 报告主线程 `EXC_BREAKPOINT/SIGTRAP`。调用栈从 Koffi `ForwardCallGG` 进入 `makeKeyAndOrderFront:`，AppKit 的键窗口通知又同步进入 Electron/Node/V8。Workspace 与 Settings 改由 Electron 排序、显示和激活。AppKit 原生 `isVisible` 仅用于辨别已排序但被其他 Space 遮住的窗口。桌宠的命中窗口从创建起即无键盘焦点，右键菜单宿主使用 `showInactive()`。浮层的 Electron 兼容路径统一跳过进程策略变更，Dock 协调器负责 `regular/accessory`。
- **中文输入法**：隔离的 Electron 41.10.4 探针观察到，后台伴随窗口有时已经是 `keyWindow`，Chromium 响应者仍然没有当前输入法上下文。手动编辑时可取得由 `RenderWidgetHostViewCocoa` 持有的上下文，并收到简体拼音组合开始和结束。对照的常规 `NSWindow` 加公开跨应用全屏标志后仍只归属普通桌面 1。正式聊天保留 `type: "panel"`。原生键窗口确认后才交接编辑焦点，移动或调整尺寸时只让当前文本客户端刷新候选位置。AppKit 持有输入法生命周期。[Electron 键窗口实现](https://github.com/electron/electron/blob/v41.10.4/shell/browser/native_window_mac.mm#L440-L521) · [AppKit 文本输入上下文](https://developer.apple.com/documentation/appkit/nstextinputcontext)
- **悬浮**：正式版 WindowServer 记录中，桌宠本体为 level 1500，Chrome `516` → ChatGPT `495` 切换时屏幕坐标保持 `(1521, 874)`。聊天面板为 level 3，归属 `[1, 495, 516]`，动画中随 Space 横移，切换后回到锚点。继续由 macOS 管理聊天的用户 Space 成员关系，保留系统输入法和鼠标路径。私有 SkyLight Space 继续用于桌宠与非输入浮层。最后的独立修复让 hitWin 创建后立即与桌宠本体同步，不依赖首次打开普通窗口才恢复固定层级。

### 验收

- 78 项窗口、Dock、Settings 和聊天定向测试通过。外围检查发现的 Dock 图标、旧 Agent 菜单预期及 Windows 屏幕捕获测试失败与基线一致。隔离探针开发中产生过一次开发 Electron 崩溃，正式 App 崩溃报告早于本轮探针。未运行完整 Electron GUI 测试。
- 首次签名部署后，Chrome 全屏 `516` 可从桌宠打开紧凑聊天并原地展开，窗口 `86604` 从 368×50 变为 360×800，Chrome 继续在前台。实际切换到 ChatGPT 全屏 `495` 后仍显示同一面板。通过桌宠入口从 Chrome 全屏创建原生 Workspace `86656`，桌面 `1` 落地，Character OS 在前台。一次点击切换至总览。原生最小化按钮使该窗口不可见，系统 Raise 请求复用原 ID。Workspace 的「服务与连接」显示辅助功能「已授权」。
- 最终构建用 `npm run deploy:mac` 部署，签名 `Character OS Local Development`，CDHash `494f8e00498953fd9d0addfd4d3c315561c065e7`，四个 Helper 校验通过，designated requirement 保持一致，本地健康端点 HTTP 200。部署使用已校验的 Electron 本机缓存并省去远程时间戳。应用刚启动、工作台尚未打开时，桌宠与 hitWin 均已处于 level 1500。Chrome 全屏中的系统右键菜单窗口实际出现，Chrome 仍在前台、Space 保持 `516`。
- 正式 App 候选框贴近光标、三 Space 中分别使用数字键/方向键/空格完成选词，以及长时间交替点击中红黄绿按钮是否复现异常，留给用户用物理键盘和触控板确认。隔离探针的拼音组合记录和正式版的输入焦点检查不替代该验收。

## 2026-11-30 · macOS 窗口唤起与聊天面板

代码 checkpoint `47de9085`，基线 `d6f898ce`。Workspace 与 Settings 的复用路径先恢复最小化窗口，再通过 AppKit 选定实际目标为 main/key，最后按需激活应用。旧代码先激活整个应用，再调用目标的 `show()`，该顺序会让系统先面对已有的 main/key 窗口。首次显示使用 Electron 原有的窗口激活。工作台的 BrowserWindow/BaseWindow 宿主、WebContents、页面和滚动状态保持原路径。普通窗口维持 level 0 和所在 Space 的归属。

聊天尺寸切换沿用同一 `type: "panel"`。旧路径在有普通窗口的情况下仍可能切换全应用 `regular/accessory`，并对已显示窗口重复发出 `show()` 和 `focus()`。Electron 41 的原生 NSPanel 已支持不激活应用的键盘焦点。本轮移除了聊天与策略切换的耦合，尺寸操作仅调整原窗口布局，缺少键盘焦点时请求该面板的焦点。已有跨 Space 配置和 IME 窗口级别继续使用。[Electron 41.10.4 原生窗口源码](https://github.com/electron/electron/blob/v41.10.4/shell/browser/native_window_mac.mm#L440-L478)

### 定向测试与实机记录

- 78 项窗口、Dock、Settings、聊天及原生调用顺序定向测试通过。额外运行 Dashboard 测试为 66 通过、2 失败。额度 Spark 源码断言及 Codex profile 标题的两项失败与修改前基线一致。未运行完整 Electron GUI 测试。
- 正式版复用 `Character OS Local Development`，CDHash `56d472aa234a97c1d6466cc9cbff72438765507f`。四个 Helper 校验通过，designated requirement 一致，应用健康检查 HTTP 200。部署沿用已校验的本机 Electron 缓存，本次省去远程时间戳。正式版「服务与连接」显示 macOS 辅助功能「已授权」。
- **普通桌面 1**：通过桌宠首次创建 Workspace，窗口 `83808`，level 0，仅归属 Space 1。观测到最小化后不可见，通过系统 Raise 恢复同一窗口并在 Workspace 中读取辅助功能状态。Settings 以独立 level 0 窗口 `84093` 打开，具有关闭、最小化和全屏按钮。
- **Chrome 全屏 516 和 ChatGPT 全屏 495**：窗口 `84158` 从 Chrome 的紧凑面板起，经过 ChatGPT 仍可见，返回 Chrome 后从 368×50 原地变为 360×800，展开前后 Space 均为 516，前台均为 Chrome。Chrome 中也观测到同一 ID 缩回紧凑状态，Space 仍为 516。两处全屏和普通桌面均记录了真实 Space ID 和前台应用。
- **普通桌面 1 再复验**：同一面板 ID `84158` 连续展开、缩小、再展开和收起。展开及缩小后输入框取得焦点，期间 Space 1 保持一致。中文文本通过正式聊天发送，真实模型回复「收到」。用的是中文粘贴，系统输入法候选窗未单独实测。收起后从桌宠重新打开 Workspace，创建普通窗口 `84352`。
- 中断后复核了 WindowServer 记录。11 月 30 日 20:29:29（UTC+8）从 Chrome 全屏 516 回到普通桌面 1。20:29:45、20:29:52、20:30:01 和 20:30:19 从 ChatGPT 全屏 495 回到桌面 1。每次落地时 Character OS 都在前台，复用 level 0 窗口 `84352`，Space 归属始终为 `[1]`。Chrome 和 ChatGPT 之间直接切换时，同一工作台在全屏停稳后均不可见。手动操作的点击事件未同步记录，部分回桌面轨迹只能核实窗口和前台应用变化。
- ChatGPT 495 中，Workspace `84352` 保持打开但位于桌面 1，聊天面板 `84158` 能原地打开紧凑状态并收起。自动化在 Workspace 打开时只能选中工作台，尚未可靠触达全屏上的桌宠入口。ChatGPT 全屏的展开缩小组合、桌宠入口恢复最小化工作台、从全屏首次创建工作台，以及 Settings 的跨 Space 唤起仍应单独复验。旧版两次偶发故障没有逐项复现，已确定的是上文的调用顺序和策略切换路径。
- 12 月 1 日复验已安装签名版，严格签名校验与本地 HTTP 健康检查通过，designated requirement 与部署时一致。Workspace 仍显示辅助功能「已授权」，无需重新授权。重新运行的 78 项定向测试全部通过。

## 2026-11-30 · Telemetry Query Tools

分支 `feature/character-telemetry-v1`，起点 `731be24b`。Workspace 总览和遥测页共用四项指标组件，显示今日 Token、缓存命中率、Codex 最近生成均速和 Antigravity 最近生成均速。遥测页保留 60 秒曲线、Token 消耗趋势及默认折叠的高级详情。

| 工具 | 可查询范围与口径 |
| --- | --- |
| `get_telemetry_summary` | 本地用量、缓存命中率及配对分子/分母、各来源记录口径、已埋点请求结果、最新用量、生成统计、TTFT 和当前活跃会话。 |
| `query_telemetry_history` | 今日、昨日、最近 1 分钟至最近 30 天和保留期内的自定义区间。支持分时段、累计、按 Agent 家族/客户端/模型/档位/项目/会话分组排名，以及用量记录分页。记录保留请求、步骤和累计计数增量的原有口径。 |
| `query_generation_metrics` | 支持按指标、模型及推理档位分组，并可分页看请求级有效时长和输出量。均速用可归属输出除以有效生成总时长，最高值取单次请求均速。不同来源、计时范围及准确性各自统计。当前 SSE 观测和生成中估算独立返回。Codex TTFT 按回合，Antigravity 和 Character OS 按请求。 |
| `get_work_summary` | 汇总实际活动、Agent Registry、委托台账、项目、会话、Token 消耗和当前额度。台账按派发时间筛选，并独立列出当前未结事项。任务完成依台账证据。可读任务结果和会话摘录沿用 `get_task_result` 与 `read_session_history` 的确认流程。 |

查询从现有 Core 的标准化记录读取。历史上限为最近 30 个本地日，并受用量 100,000 条、生成 20,000 条的保留上限约束。最近 7 天和 30 天以本地日历日为单位，最近 24 小时为滚动范围。自定义区间左闭右开，超出保留期的部分明确标记。生成项目归属优先使用记录字段，旧记录仅在同一会话能唯一匹配到项目时回填。空值表示未知，零表示有观测的零。不同时间覆盖、Token 子集、采集来源、计时及置信度保留在结果中。

筛选和聚合在本机执行。项目分组默认返回散列 ID，提供项目名称需要主界面明确确认。工具默认返回有界的统计、分页元数据与已观测状态。模型只在相关问题里调用，无自动数据库注入或任意 SQL 接口。任务正文和会话摘录使用单独确认。

### 正式版验收

- 已配置的 DeepSeek 通过正式聊天端完成用量和综合工作两轮自然语言验收。用量轮的步骤记录依次为 `get_telemetry_summary`、两次 `query_telemetry_history`，返回当日已记录 Token、七日 Codex 和 Antigravity 分组及最高消耗模型。该轮记录的七日数值分别为 630,337,792 和 226,644,518 Token，最高消耗模型为 `gpt-6.2-sol`。
- 工作轮实际完成 `query_generation_metrics`、`get_work_summary`，并调用既有的 Agent 状态、额度和模型目录工具。答复区分了 Codex 活动窗口、Antigravity 原生流式阶段和含 TTFT 的请求时间，再结合额度与模型可用性给出建议。项目名称或私有正文共享没有在实机请求中启用。
- 缓存和总量口径经追加复验。最终版的工具步骤中再次完成 `get_telemetry_summary`、`query_telemetry_history` 和两次 `query_generation_metrics`。模型报告了 +49,658 Token 的报告总量差额和正确的缓存配对分母。Codex 模型总输出 51.98 tok/s（224 个样本）与 Antigravity 流式阶段 130.17 tok/s（640 个样本）的主体说明正确区分计时。模型答复另有一句附注混用了 Antigravity 两种 TTFT 口径，结构化工具结果仍独立给出含 TTFT 的端到端指标和不含 TTFT 的流式阶段指标。
- 正式版遥测页已见四项指标、60 秒实时图、Token 趋势和收起的高级详情。部署前 8,384 条用量和 3,086 条生成记录逐 ID 核对全部保留。最终构建 `CDHash=984efdc7b0125bedf47a35f9c64a3c5d00789239`，签名及四个 Helper 校验通过，designated requirement 一致，本地健康检查 HTTP 200。本机部署沿用已验 SHA-256 的 Electron 缓存和 `Character OS Local Development` 证书，本次使用无远程时间戳的构建参数。
- 37 项定向测试通过，覆盖自定义区间、分组与分页、零值、请求口径、加权速度和不同 TTFT 范围、缓存配对分母、任务证据、项目名称批准与取消，以及现有聊天和遥测测试。未运行 Electron GUI 全量套件。

## 2026-11-29 · Telemetry v1.1 生成吞吐

功能分支 `feature/character-telemetry-v1` 基于 `59455828`。Codex 采集 checkpoint 为 `44a09404`，Antigravity 采集为 `666f570e`，Workspace 和桌宠摘要为 `2766622c`，准确性显示修正为 `e4fba42d`。

### 数据口径

| 数据源 | 速度和 TTFT | 覆盖边界 |
| --- | --- | --- |
| Codex Desktop / CLI rollout | `token_usage_record` 给出响应级模型输出和推理 Token。用同一响应的 `Reasoning`、`AgentMessage` 起止时间取并集，排除工具执行、用户等待与空档。正文使用 `content_token_count` 的本地分词计数，缺失时才采用文本长度估算。TTFT 来自 `task_complete.time_to_first_token_ms`，按回合展示。 | 工具参数缺少对应生成窗的响应只显示可测正文、推理子集。缺少完整计时或无法归属时留空。本机日志未见 `item_started` 或正文 delta，无逐 Token/TBT 数据。 |
| Antigravity Desktop / IDE / CLI | 只读 SQLite `conversations/*.db`，按 `gen_metadata.step_indices` 关联到唯一 `steps` 的 `PLANNER_RESPONSE`，校验两边输出数。端到端均速为总输出 ÷ 创建至生成结束（含 TTFT），流式阶段均速为总输出 ÷ 原生 `streaming_duration`（至少 150 ms 且与步骤计时吻合）。TTFT 和输出构成来自生成元数据。 | 非推理输出包含生成的工具参数。SQLite 未提供可见正文独立计时或逐字流。已完成或带真实完成时间的清理步骤可采样。CLI 目录没有本机样本。 |
| Character OS API | 本机观测 SSE 正文文本，Token 数为估算。60 秒按接收时刻画图，最近一小时展示完成请求的首末增量均速。 | 仅观测到的可见正文，不含隐藏推理和工具参数。保留原有聊天流与消费统计。 |

Workspace 提供 60 秒和 1 小时窗口，各客户端独立显示。Codex 和 Antigravity 仅按完成时间绘制实测样本，空档保持空白。会话均速按同口径的总 Token ÷ 总时长加权，峰值取可测请求峰值。悬停摘要将完成请求的速度标为「请求均速」。本机没有稳定的生成阶段进度事件可支持进行中速度估算。开始、结束、工具、等待等状态仅在存在近期事件时展示。

沿用本地 `telemetry-v1/history.sqlite`，增设独立 `generation` 表，最多 30 天及 20,000 条。既有消费记录和计算口径保留。Codex 对最近 48 小时改动的既有日志至多回读尾部 8 MiB 来补采计时，回读期间跳过消费写入。Antigravity 启动补采最近 48 小时有改动的数据库，每库至多 512 条生成记录，之后随 DB/WAL 增量读取。2 MiB 以上的原生元数据行跳过。使用响应或原生用量标识的散列去重。生成表仅保存数值、时间及最小归属元数据。

### 参考项目核查

- **Agent Speed** `1f4ee58`（MIT）从只读 SQLite 增量采集完成时间窗，每数据库约 500 ms 节流。活动期间采用近期可信的同 Agent、同模型或数据源速度估算，将估算和已完成请求分开；本轮采用本地只读数据路径和独立口径。 [SQLite 读取](https://github.com/zoefix/agent-speed/blob/1f4ee58/macos/Sources/AgentSpeedCore/Antigravity/AntigravityDatabase.swift) · [速度估算](https://github.com/zoefix/agent-speed/blob/1f4ee58/macos/Sources/AgentSpeedCore/Engine/LiveRate.swift)
- **antigravity-usage-monitor** `acf06dc`（GPL-3.0）解析 SQLite 原生字段，速度使用总输出 ÷ `finishedGeneratingAt - createdAt`，防止缓冲的工具参数令原生流式时长失真。Character OS 独立实现同口径，并把经步骤时间戳交叉校验的流式阶段单列。 [速度公式](https://github.com/yuhuan-dev/antigravity-usage-monitor/blob/acf06dc/sidecars/panel/trajectory-metrics.mjs) · [SQLite 字段](https://github.com/yuhuan-dev/antigravity-usage-monitor/blob/acf06dc/sidecars/panel/backend/cli-sqlite-reader.mjs)
- **agy-pulse** `2314ae7`（MIT）优先用插件 RPC 的原生 TTFT、流式时长和用量，页面每 2 秒刷新；仅有 transcript 时用过滤后的步骤间隔估算端到端速度，decode 留空。 [采集和公式](https://github.com/evenluo/agy-pulse/blob/2314ae7/sidecars/context-monitor/metrics.mjs)
- **Codex Statusbar** `17f0ddd`（MIT）按回合同步输出计数与推理、正文时间窗并集，使用 0.35 权重平滑并可保留上一测量。本轮仅在响应窗口可归属时采样，图表保留原始离散点。 [窗口与速度算法](https://github.com/dongyue-19/codex-statusbar/blob/17f0ddd/src/CodexStatusbar/TpsTracker.cs)
- **Codex Speed** `9022492`（MIT）从本地 OTLP 读取 provider/engine TTFT 和 TBT 直方图，并读回合 Token 指标。可选实验是仅对未来单次 Codex 启动显式设置 `--enable runtime_metrics` 与 localhost OTLP exporter；实际计时字段取决于供应商，按维度聚合的直方图无法直接恢复本机外部会话的可见增量。当前未改 Codex 配置。 [直方图解析](https://github.com/xutianyi1999/codex-speed/blob/9022492/src/metrics.rs) · [Codex OTEL 文档](https://github.com/openai/codex/blob/main/codex-rs/otel/README.md)
- **agy-token-stats** `053bcaa`（MIT）靠 transcript 的用量和文本比例估算推理份额，未提供原生生成计时。本轮使用可配对的原生计数。六个参考项目均未复制源码。 [transcript 解析](https://github.com/vikrant82/agy-token-stats/blob/053bcaa/src/agy_token_stats/parser.py)

### 本机验证

- Codex CLI `0.169.0-alpha.11.1` 的当前开发回合已用应用同一增量读取器验证。监听启动后从当前真实会话收到了两条新样本。一个可见输出样本使用本地分词的 66 tok 和 1.618 s 消息窗口，约 40.8 tok/s。该会话最近记录的回合 TTFT 为 7,800 ms。工具密集回合中另有独立的推理样本，请求无可归属的总输出窗口时保持空缺。
- Antigravity Desktop 2.35.2 的真实开发数据库得到 687 条端到端采样及原生 TTFT，其中 640 条具备通过验证的流式阶段时长。20:39:24 的真实请求有输出 288 tok（推理 43、非推理 245），请求均速 29.5 tok/s，原生流式阶段 64.9 tok/s，TTFT 5,331 ms。Desktop transcript 仅有完成步骤的创建时间和总量，顶层 `annotations/*.pbtxt` 本机样本只有标题及查看时间。定向测试验证读取已有 WAL、后续提交可见、镜像去重及短窗拒绝。
- 正式版 Workspace 已见 Codex 最近 60 秒内的请求点，Antigravity 60 秒窗无新样本、切换一小时可见真实请求点及 5,331 ms TTFT。修正标注后在最终签名版复验了 29.5 tok/s 请求均速与 64.9 tok/s 原生流式阶段。验收期间已有 Antigravity 会话处于空闲，未额外发起模型请求，也未重复跑 Character OS API 实机调用。活跃 Antigravity WAL 更新、API SSE 与悬停速度摘要的数据层本轮以定向测试覆盖。
- 部署前的 3,378 条消耗记录全部保留。最终复验时生成表有 707 条 Codex 采样和 687 条 Antigravity 采样，消耗表有 3,535 条记录。最终构建 `CDHash=98268f612232f89eeed5adb6ebf4705442b3c84b`，复用 `Character OS Local Development`，签名及四个 Helper 通过，designated requirement 一致，正式 App 启动及本地健康检查 HTTP 200。
- `node --test test/character-telemetry.test.js test/character-chat.test.js` 共 17 项通过，另通过 renderer 语法检查和 `git diff --check`。没有运行 Electron GUI 测试套件。

## 最新轮次（2026-11-29 20:37 · Workspace 窗口行为与 Telemetry 可视化完善）

分支 `feature/character-telemetry-v1`，在 `509bdcf9` 基础上新增 4 个模块化 checkpoint（`cfc2d011` → `58e75a72`），不带环境变量直接 `npm run deploy:mac` 自动复用 `Character OS Local Development` 证书部署正式版 `/Applications/Character OS.app`（`CDHash=66bc8b73cd856e8897cc656e094b01d0a8c93aec`，4 个 Helper 校验通过，Designated Requirement 与前两版完全一致）。

### 1. 真实实机通过（正式签名 `/Applications/Character OS.app`）

| 模块 | 实机验证结果 |
| --- | --- |
| **Workspace / Settings 原生普通窗口行为** | 新增 `applyOrdinaryMacWindowBehavior`（`Managed \| ParticipatesInCycle \| FullScreenPrimary`，`level=0`，显式清除 `CanJoinAllSpaces / FullScreenAuxiliary / MoveToActiveSpace / Stationary`）；移除后台周期性 `setThirdPartyFullscreenSpace` 切换，普通窗口存在期间持续保持 `regular` 策略参与 Dock / Mission Control / Window 菜单；创建前先晋升 `regular` 并在刚由 `accessory` 切换时等待 WindowServer 生效（`~120ms`）后再 `app.focus({ steal: true })` + `show()`。<br>- **TextEdit 全屏 Space (`id=484`) 实机验证**：点击桌宠唤起伴随式聊天面板停留在全屏 Space 内且输入框获得 key 焦点；收起聊天后仍停留在全屏 Space；从全屏 Space 主动打开 Workspace 时不再先悬浮于全屏应用上方，平滑原生切换至普通桌面 Space `id=1` |
| **Workspace 页面与遥测状态持久化** | 新增 `src/workspace-ui-state.js` 原子持久化至 `~/Library/Application Support/Character OS/workspace-ui-state.json`（并修复桌宠悬停「工作台」按钮不再强行传 `"overview"`）。实机验证：<br>- 完整退出并重启正式 App 后，打开 Workspace 自动恢复上次页面（`telemetry`）、时间范围（`7d`）、统计模式（`cumulative`）与客户端筛选（`antigravity-desktop`）；<br>- 点击原生红色关闭按钮关闭 Workspace 并重新打开后，精准恢复 `view=telemetry`、`scrollTop=260`、`range=7d`、`chartMode=cumulative` 与筛选条件 |
| **Telemetry 坐标轴、悬停 Tooltip、口径与概览重排** | 1. **概览 4 大核心 KPI 重排**：`今日累计 Token`、`最近一次请求`、`区间平均消耗速率 (i)`、`活跃会话`；实时可见输出速度与最近 60 秒曲线移至独立「实时可见输出吞吐」区域（保留 Codex 单次生成平均输出速度于 Agent 明细）。<br>2. **坐标轴与标题**：SVG 图表支持 4–6 档整洁 Y 轴主刻度（`K/M/B` 紧凑单位）与横向网格线，X 轴按区间与窗口宽度动态排布（`1h` 每 10 分钟、`1d` 每 3 小时、`7d` 每日 `11/23–11/29`），实测全区间 `xOverlap=false`；图表顶部明确标出 `纵轴单位`、`峰值单桶 / 区间累计`、`纵轴上界`，累计模式改用面积折线图 + 悬停十字准星。<br>3. **交互式悬停 Tooltip**：悬停柱形或累计数据点实时展示精确时间桶/截至时间、总 Token、非缓存输入、缓存输入、输出、推理 Token（可用时）与请求数，明确区分无记录时段与 0 消耗且不重复计入子集。<br>4. **区间平均消耗速率（`tok/min`）**：核实并统一公式为「选定区间已记录总 Token ÷ 实际已流逝分钟数」（`core.js` 按 `effectiveEndAt - startAt` 计算，未来小时不计入分母且累计曲线止于当前时段），`ⓘ` 悬浮卡片完整展示实时分子/分母公式、包含字段、当前未结束时段与数据覆盖说明 |
| **悬停面板 Codex / Antigravity 独立遥测摘要** | 保留 4 类额度与 3 个快捷入口（不恢复额度环），`hoverSnapshot` 与 `pet-halo-renderer` 拆分为 Codex 与 Antigravity 两行独立摘要（空闲仍保留模型、最近请求 Token、`本端今日` 与更新时间），下方以 `全平台今日累计` 明确区分总计，Character OS 流式时额外展示顶部实时 `tok/s` 条。实机截图核验：窗口高度 `262px / 270px` 零裁剪，同时显示 `Codex · gpt-6.2-sol · 38分钟前 · 最近 49.8k tok · 本端今日 127.97M tok`、`Antigravity · gemini-4-neon-xhigh · 2分钟前 · 最近 437.9k tok · 本端今日 116.84M tok` 与 `全平台今日累计 244.87M tok` |
| **Accessibility 跨版本保留** | 第 3 次连续签名构建（新 `CDHash=66bc8b73...`）在独立 LaunchServices 进程（`ppid=1`）下，未做任何重新授权直接通过 `Accessibility: authorized / trusted: true / disagreement: false` |

### 2. 仅通过自动化测试

- 9 组定向 Node 单测共 **91/91 项通过**（含新增 [workspace-ui-state.test.js](file:///Users/cjy/projects/character-os/test/workspace-ui-state.test.js) 及更新的 [mac-dock-visibility.test.js](file:///Users/cjy/projects/character-os/test/mac-dock-visibility.test.js)、[character-telemetry.test.js](file:///Users/cjy/projects/character-os/test/character-telemetry.test.js)）；遵循约束未运行全量 Electron GUI 测试套件。

### 3. 尚未验收

- 未在另一台独立 Mac 上做跨设备安装与 Gatekeeper 验证。
- 本机暂无 Antigravity CLI（`~/.gemini/antigravity-cli/brain`）真实生成日志。
- 未用真实物理鼠标在多显示器间拖放 Workspace 后验证跨屏坐标恢复（主屏关闭重开尺寸与滚动恢复已实测）。

### 4. 客观平台限制

- Codex / Antigravity 仍不提供无侵入实时可见输出流，仅展示原生消耗趋势与已完成消息平均速率（Codex），实时 `tok/s` 诚实标示不可用。
- `Character OS Local Development` 仅限本机开发与权限保留，未经 Apple Developer ID 签名与公证；内置角色素材受 `assets/LICENSE` 约束。

---

## 上一轮（2026-11-29 晚 · Antigravity 接手收口）

分支 `feature/character-telemetry-v1`，起点 `5bb29ea3`（保留 Codex 全部既有提交与用户数据），本轮完成 6 个功能 checkpoint（`746358db` → `409db03f`）并连续部署两次真实签名版 `/Applications/Character OS.app`。

### 1. 真实实机通过（正式签名 `/Applications/Character OS.app`）

| 验收项 | 实机证据 |
| --- | --- |
| **P0-1 伴随式聊天面板跨 Space 悬浮** | `type: "panel"`（`ElectronNSPanel`）+ 伴随态临时降级 `activationPolicy="accessory"` + 1s 第三方全屏 Space 跟踪，与 Workspace/Settings 普通窗口严格解耦。实机在 Workspace 保持开启状态下进入真实 TextEdit 全屏 Space（`id=379, type=4`），点击桌宠唤起聊天停留在全屏 Space 内未跳回桌面，输入框获得 key 焦点并正常输入中文（`全屏悬浮输入测试`），失焦保持可见，重新聚焦仍在全屏 Space；Workspace 全程保持标准 macOS 原生窗口 |
| **P0-2 本地稳定签名与连续双次部署** | 复用本机既有证书 `Character OS Local Development`（`6CD2596CC0D6A6989A634057A007F427EED6FE60`），持久化配置写入仓库外 `~/.config/character-os/local-signing.json`（不入 Git）。<br>- **Build #1**（显式传 `CHARACTER_OS_SIGN_IDENTITY`）：`CDHash=c980bd28792bf93293310be2af5fe3e4ee9a1fc2`，`Timestamp=17:42:55`，4 个 Helper 全部校验通过；用户在系统设置移除旧 Ad-hoc 条目并重新添加 `/Applications/Character OS.app` 一次后，独立 LaunchServices 进程（`ppid=1, coalition=21886`）确认 `Accessibility: authorized`，Codex（8 会话）/ Antigravity（9 会话）AX 正常。<br>- **Build #2**（**不传环境变量**直接 `npm run deploy:mac`，含 `409db03f` 修复）：自动读取本地配置完成签名，`CDHash=c5b073db22d324cbf1c436b9b1d02be4d2b4758d`，`Timestamp=19:09:18`，4 个 Helper 校验通过；**两次构建 Bundle ID 与 Designated Requirement 完全一致**（`designated => identifier "ai.junyuchen.characteros" and certificate leaf = H"6cd2596cc0d6a6989a634057a007f427eed6fe60"`）。在用户**未重新授权**前提下，独立 LaunchServices 进程（`ppid=1, coalition=21989`）`Accessibility` 保持 `authorized / trusted: true / disagreement: false`，Codex 与 Antigravity AX 立即可用 |
| **P0-3 聊天全链路流式输出** | 新增 `chat:stream` 增量补丁通道（首字/状态切换 0ms 立即推送，后续 32ms 合并）与 `backgroundThrottling: false`，区分 `waiting` / `reasoning` / `tool-calling` / `tool-running` / `answering`。实机完成 3 项验证：<br>1. **16.0s 长文本回复**（4,184 字）：SSE 首字 `654ms` → IPC 首推 `0ms` 延迟，2,222 条 SSE delta → 354 次 IPC 推送 → 353 次增量渲染（IPC→Renderer 延迟 `0–1ms`）；<br>2. **多工具只读对话**：依次执行 `get_quota` 与 `list_agent_sessions`，完整展示「等待首个输出 → 前置正文 → 正在准备工具调用 → 工具完成 → 等待模型继续输出 → 增量流式总结（875 字 / 57 次 patch）」；<br>3. **生成中切换 Finder 再返回**：失焦期间（`hasFocus: false`）正文从 214 字持续推进到 958 字（22 → 90 次 patch），返回后无卡顿衔接完成 |
| **P0-4 Workspace 动态遥测与 Token 消耗趋势** | 新增 `1m / 1h / 1d / 7d / 30d` 消耗趋势、`分时段消耗 / 累计消耗` 切换、会话筛选、`tok/min` 已完成请求聚合速率与 `tok/s` 实时可见流严格区分、事件驱动推送（450ms 合并）+ 活跃 1s / 空闲 10s 自适应刷新。实机确认：DeepSeek 流式期间 60 秒实时曲线连续攀升（`132.4 → 197.3 tok/s`，15 个非零秒桶连续推进）；空闲/非流式明确标示 Codex / Antigravity 实时 `tok/s` 不可用；Build #2 修复切走窗口时误显「遥测暂不可用。」（`statusHidden: true`） |
| **P0-5 桌宠悬停遥测摘要** | 保留原有 4 类额度（未恢复额度环），下方展示紧凑遥测摘要（即使无实时 TPS 也显示最近请求与今日累计）。实机确认：窗口尺寸无裁剪，Antigravity 活跃时显示 `Antigravity · gemini-4-neon-xhigh · 最近 96.9k tok · 今日 212.72M tok`；Character OS 流式时优先切换显示 `Character OS · deepseek-chat · +1 · ≈132.4 tok/s · 最近 9,465 tok · 今日 213.95M tok`。Build #2 修复悬停面板 `pet-halo:hover-surface` IPC 通道 |
| **P1 Antigravity 实时增量采集** | 以本轮真实 Antigravity Desktop 会话（`af946aa7-0a48-45fd-b507-9e9d797b5c98`）实机验证：SQLite 记录从 3,040 增量增长至 3,198（`antigravity-desktop` 从 1,107 增至 1,181，当前会话增量入库 163 步、43.98M tok、最新步骤 19:13:16 秒级可见），模型 `gemini-4-neon-xhigh` 与档位 `xhigh` 识别准确，全库 `total=3198 / uniq=3198` 零跨客户端镜像重复（未见 `antigravity-ide` 重复记录；`~/.gemini/antigravity-cli/brain` 当前为空目录） |

### 2. 仅通过自动化测试

- 9 组定向测试共 92 项全部通过（`mac-dock-visibility`、`phase-a-window-quota`、`settings-window`、`mac-window`、`character-chat`、`personal-agent-core`、`chat-model-profiles`、`character-telemetry`、`macos-alpha-packaging`），覆盖伴随态策略切换、多轮工具流式补丁、无数据与真实零消耗区分、本地签名配置持久化及原子回滚。
- 依据执行原则，未在沙箱内运行全量 Electron GUI 测试套件以避免重复触发 macOS `HIServices` 崩溃弹窗。

### 3. 尚未验收

- 未在另一台独立 Mac 上执行跨设备迁移或 Gatekeeper 验证。
- Antigravity CLI（`~/.gemini/antigravity-cli/brain`）在本机暂无真实生成会话日志，未单独对 CLI 生成日志做增量实测。
- 未用鼠标长距离物理拖拽桌宠并在多显示器/中文输入法候选框弹出状态下做逐帧视觉录屏验收（全屏 Space 下输入框中文写入已实测）。

### 4. 客观平台限制

- **Codex / Antigravity 实时可见输出 `tok/s`**：两客户端当前均不暴露无侵入实时可见输出流，页面与悬停摘要严格标示不可用，仅展示基于已完成请求原生计数的消费趋势与速率（`tok/min`）。
- **Keychain 跨版本读取**：从 Ad-hoc 切到 `Character OS Local Development` 后首次读取需批准系统钥匙串提示；Build #2 换版后首次 `listModels` 解密耗时 `17.4s`（用户放行系统钥匙串访问提示后解密成功，无需重新输入 API Key）。在非 Apple Developer ID 的自签名证书场景下，macOS 传统登录钥匙串对新 CDHash 仍可能弹一次访问确认，属系统安全策略限制。
- **签名与公证范围**：`Character OS Local Development` 仅适用于本机个人开发与权限保留，未经 Apple Developer ID 签名与公证，不可用于公开发行；内置桌宠角色素材仍受 `assets/LICENSE` 限制。

---

## 前一轮（2026-11-29 下午 · Codex 阶段）

分支 `feature/character-telemetry-v1`，本轮起点 `496c5e45`。本轮保留现有聊天、委托、额度和遥测数据，部署仍使用 `npm run deploy:mac`。

## 修复与实机结果

| 模块 | 结果 |
| --- | --- |
| Electron 崩溃 | 11 月 29 日 14:32–14:42 的 26 份报告对应仓库的 Electron 测试子进程。主线程在 HIServices 注册 AppKit 应用时 `SIGABRT`，与三次完整测试重合。11 月 28 日另有一份开发版 Koffi Worker 崩溃，对应已有修复 `a656060d`。本轮完整测试和部署后未发现新增 Electron 或正式应用报告 |
| 测试隔离 | 本机 `npm test` 保留 Node 测试。macOS 原生 GUI fixture 从已登录桌面的终端运行 `npm run test:mac-gui`，串行使用临时 profile。CI 继续覆盖原生 fixture。部署只匹配正式应用和常规开发入口 |
| Workspace / Settings | 恢复原生标题栏、黄绿红按钮及系统窗口生命周期。实机进入并退出 Workspace 全屏，操作 Settings 最小化并从系统 Window 菜单回到 Settings 和 Workspace。仍有普通窗口（含最小化）时保留 Dock 和正常应用激活策略。Finder 失焦后的可见性、Mission Control 跨 Space、拖动和缩放未逐项完成实机测试 |
| Accessibility | 区分实际未授权、暂不可检测、Worker 不可用和目标界面不可访问。应用直接检查当前进程的 trust，确认持续的 false 才提示授权，保留新鲜的 Worker 反证。部署前后实测指定要求从 `17c2d3ae…` 变为 `f20874cc…`，正式 App 显示需要授权。本机没有可用代码签名证书，稳定签名跨部署保留授权尚未实测 |
| 流式聊天 | 快照与渲染刷新期间不读 Keychain。真实 DeepSeek（返回模型 `deepseek-flash`）实测生成中出现增量，最后正常落成完整消息，未出现钥匙串弹窗。首个有效输出 454 ms，请求 1,232 ms，原生 3,398 输入、3,200 缓存、106 输出、3,504 总量 |
| 真实委托 | 从 Character OS 确认卡向已有 Codex 验收会话后台投递单条无工具、无文件修改的验收消息。任务从 `delivered` 到 `completed`，收到预期验收标记。委托的三轮模型请求分别入库 |
| Telemetry | Workspace 实机显示更新中的 Codex 计数、可读取的 Antigravity 历史、真实 DeepSeek usage，以及 60 秒可见输出峰值 101.3 tok/s（标注估算）。当前 Codex / Antigravity 实时可见输出保持不可用。桌宠悬停实显未捕捉到，Antigravity 未额外发送真实模型请求 |
| 本机开销 | 正式应用主进程两次观察约 0.1%–2.6% CPU、240–246 MiB RSS。遥测主库约 2.1 MiB，该时刻 WAL 约 452 KiB。这些是现场样本，缺少关闭遥测的同场景对照 |
| 正式部署 | 安装 `/Applications/Character OS.app`，签名校验和本地端口健康检查通过。当前构建仍采用 Ad-hoc 签名 |

## 测试与剩余限制

- 137 项定向测试通过。完整套件 16,301 项，15,863 通过、311 失败、17 取消、110 跳过。按测试名称对比本轮起点，无新增失败。11 个 GUI fixture 已移到独立的本机运行方式；聊天配置换端点的旧测试修正为更新同一 profile。
- 历史失败集中在旧 Settings DOM 契约、已裁剪或变更的 Mobile Preview / DeepSeek Harness / OpenCode 分支功能，以及本环境受限的 loopback、子进程和 GUI 启动。也有旧额度头部和窗口策略断言。正式版四类额度、聊天、委托和遥测均有实机证据；历史失败仍保留在测试套件。
- 当前可见曲线使用 SSE 文本估算。真实请求未返回推理 token 拆分，字段保持空值。首次生成、流中工具回合和尾帧回归已覆盖；收起、切会话和停止由定向测试覆盖。
- 证书方案及诊断证据见 [macOS 稳定性记录](docs/project/macos-stability.md)。下一次用户批准证书方案并配置有效身份后，需要用同一证书连续部署两次，核对 designated requirement 和正式 App 的 Accessibility 授权。

## 上一阶段 · Character Telemetry v1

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
