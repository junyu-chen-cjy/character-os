# Phase 11.3.5 · Organization Studio 正式前端迁移与统一遥测中心

基于 `c151adff`，分支 `feature/character-mas-runtime-v1`。以用户验收通过的独立原型 `design/org-studio/` 为唯一视觉与交互权威基准，将正式 Character OS 前端统一为一套设计语言，完整接入真实 MAS Studio、Planner、资源调度、模型目录、MessageBus、持久化事件与遥测/额度采集服务。

## 1. 已迁移的正式前端能力

1. **自动组队直达画布**（`src/architecture-studio/planner.js`）
   - 在未启动新项目草稿（`lifecycle === "draft"` 且无历史运行）中发起自动组队时，展示简洁三步进度浮层，调用真实 `planner-request` → 确定性校验 → 自动调用 `planner-accept` 并将生成团队直接落入草稿画布，取消常规自动组队的规划报告与手动应用修订弹窗。
   - 保留底层提案、校验、架构版本、付费 API 授权与 Antigravity 受限模式确认；非草稿或已运行项目的调整仍保留显式提案审批，绝不绕过运行期演化治理。
   - 规划失败时以人类可读原因呈现并保留用户目标，技术诊断折叠收纳至次级入口。

2. **单一新项目草稿与条件替换**（`src/architecture-studio/organization.js`、`studio.js`、`src/mas/studio-control.js`）
   - 左侧栏顶部保留唯一 `#newProjSlot`（空态为「＋ 新项目」，存在草稿时显示克制的 `.draft-card`，含名称、`草稿` 徽标、成员数量、自动保存状态与行内放弃按钮），移除底部重复入口；草稿不进入「历史项目」，仅在 Runtime 持久化受理启动后转正。
   - 未实质性修改的模板草稿切换模板可直接替换；存在目标或团队编辑时要求确认。

3. **创建 / 编辑 / 只读三态角色检查器与原子事务提交**（`src/architecture-studio/member.js`、`library.js`、`src/mas/organization-adapter.js`、`src/architecture-window.js`）
   - 点击「添加成员 → 空白角色 / 预置角色」先打开右侧**创建模式**检查器，配置完成后点击「创建角色」才通过 `member-change / add` 原子落入画布，取消不产生空节点。
   - 已有未启动成员进入**编辑模式**，修改仅暂存于前端草稿（消除每次点击 AI/模型/权限触发完整 SQLite 写入与长时间 CLI 探测阻塞），点击「保存修改」经新增 `member-change / batch` 在单次 SQLite 版本事务内原子提交，失败自动回滚；离开未保存编辑时提醒确认。
   - 切换 AI 绝不静默开启或关闭用户权限意图；对当前执行环境不支持或受项目限制的权限展示内联提示与 `暂不支持` 标记；选择 API 模型不自动授权付费额度，启动前仍由真实权限与预算治理校验。
   - 运行/回放态切换为**只读检查器**，展示真实绑定的 AI、服务商/账户、模型、推理强度、可折叠完整 Prompt 与已授权限，以及真实的审批、指导、范围控制与交接入口。

4. **AI 节点视觉体系**（`src/architecture-studio/organization.js`、`viewport.js`、`polish.css`）
   - 保持 `208×88` 统一尺寸、手柄与布局稳定，按真实绑定/选择区分 `Codex`、`Antigravity`、`API`（账户/服务商色 + 密钥徽标）与 `自动 · 待分配`（虚线中性态）/ `自动 · 已绑定`，绝不为了颜色多样性改变真实资源调度策略。

5. **现代团队通信、人类可读运行动态、交互式回放与失败体验**（`src/architecture-studio/observer.js`、`organization.js`、`studio.js`）
   - 右侧抽屉重构为「团队通信」（仅渲染真实 MessageBus 消息与真实人工指导，按任务指派/讨论/汇报/审计/返工分类卡片展示，绝不虚构消息）与「运行动态」（仅以自然语言呈现面向用户的里程碑，默认过滤 `model.request`、`context.built`、`harness.checkpoint` 等底层事件；原始 JSON 与序号收拢至次级「技术诊断与原始事件」弹窗）。
   - 历史回放直接复用画布节点状态投影与团队记录抽屉，顶部提供交互式时间轴（播放/暂停、步进、拖动与退出）。
   - 运行失败在顶部呈现人类可读原因、受影响成员、任务进度与安全恢复动作，错误码（含 `MAX_AGENT_ROUNDS` 等）收拢在次级诊断弹窗。

6. **统一遥测与额度中心（替代旧 Workspace 常规入口）**（`src/architecture-studio/telemetry-center.js`、`pages.css`、`src/main.js`、`src/architecture-window.js`、`settings-center.js`）
   - 直接复用 `design/org-studio/` 遥测页布局、点阵背景、卡片与「返回组织」入口，通过 `telemetry-snapshot` / `telemetry-refresh` 接入真实 `telemetry.consumption`、`telemetry.query.generation`、`liveSnapshot`、`buildUnifiedQuotaRows`、`usageReference` 与 `quotaRefreshManager`。
   - 顶部账户级订阅额度不受下方项目/Agent/模型筛选影响；时间粒度支持 `5m / 1h / 6h / 1d / 7d / 30d`；趋势图支持 `Token 消耗 / 实时速度 / 请求数` 与 `分时段 / 累计`；`Token 构成` 采用互斥分段（`未缓存输入`、`缓存输入`、`可见输出`、`推理` 绝不重复累计）并展示真实 `缓存命中率`；所有未知项明确显示 `未知`，绝不以 `0` 或 `\$0.00` 填充。
   - 移除 Dock「遥测」与设置「启动默认界面」指向旧 Workspace 的常规入口；完整保留 `src/telemetry/*`、`src/dashboard.js` 与 `src/quota-*` 底层采集与兼容服务。

## 2. 需 Codex 处理的后端工程任务（真实缺口与根因定位）

### 任务 A：`MAX_AGENT_ROUNDS` 轮次上限与可控续跑/总结契约
1. **实际用户场景**：API 成员在执行多步工具或复杂推理任务时，达到硬编码回合上限直接触发 `MAX_AGENT_ROUNDS` 失败。
2. **可复现步骤**：启动包含 API 角色的组织运行，当任务需要超过 6 轮工具/模型交互时在 `src/mas/api-harness.js:1187` 中止。
3. **当前接口及源码位置**：`src/mas/api-harness.js:1187-1194`、`src/mas/studio-control.js:708`（`maxRounds: planned?.calls || 6`）。
4. **实际错误或缺失能力**：轮次预算与角色调用预算强耦合且上限偏低（默认 6 轮），超限后直接 `failed` 且缺少收尾总结回合或用户可安全放宽轮次并续跑的后端接口。
5. **前端所需最小接口契约**：允许在任务/角色配置中区分「模型调用次数预算」与「Harness 最大推理轮次」，或在 `MAX_AGENT_ROUNDS` 失败后提供带显式确认与额外轮次配额的安全续跑接口（复用原检查点、不重放已提交副作用）。
6. **验收条件**：超过 6 轮的受控工具任务可按配置完成或安全续跑，且超限时仍保持 fail-closed 与检查点可追溯。

### 任务 B：模型切换探测缓存与错误码透传规范化（`INVALID_REQUEST` 根因）
1. **实际用户场景**：用户在编辑未启动成员切换 AI/模型时，此前每次点击均触发 `member-change` + `member-models` 两次 30 秒 CLI 探测，且非 uppercase `.code` 异常被 `src/architecture-window.js:218` 统一折叠为 `INVALID_REQUEST`。
2. **可复现步骤**：本轮前端已通过事务化暂存草稿与 20s 进程内 `member-models` 缓存消除常规卡顿；但当本机客户端未登录、CLI 返回非预期结构或 `resolveRoleBinding` 抛出未带规范 `code` 的错误时，后端仍可能返回泛化 `INVALID_REQUEST` 或阻塞 `bind()`。
3. **当前接口及源码位置**：`src/mas/architecture-planner.js:63-77`（`discover()`）、`src/mas/organization-adapter.js:128-140`、`src/architecture-window.js:214-219`。
4. **实际错误或缺失能力**：`discover()` 在 `planner` 内部缺少跨调用结果/失败缓存与更短探测超时；`compile()` / `catalog().resolveRoleBinding()` 部分异常未附带结构化错误码。
5. **前端所需最小接口契约**：`planner-options` / `member-models` 返回结构化状态（`{ models, status, reason, cachedAt }`）与快速超时回退；`member-change` 所有校验失败均返回明确大写错误码。
6. **验收条件**：客户端离线/未登录时 2s 内返回明确状态码（不再返回泛化 `INVALID_REQUEST`）。

### 任务 C：单成员级失败重试与真实 API 账单/消息富上下文
1. **实际用户场景**：运行失败横幅中用户希望针对单个失败成员安全重试，以及在团队通信中直接查看结构化任务产物链接与真实 API 账单费用。
2. **当前接口及源码位置**：`src/mas/studio-control.js`（当前仅提供整次运行级 `control / resume`）、`src/telemetry/core.js`（本地 API 遥测记录 Token，未统一记录服务商实际计费金额）、`src/mas/runtime.js`（MessageBus 消息体以纯文本为主）。
3. **缺失能力**：缺少按 `taskId / agentId` 且经副作用去重校验的单成员重试命令；本地 API 调用缺少可选的实际账单估算/回传字段。
4. **前端当前处理**：前端严格按真实能力呈现——仅在后端 `execution` 标记可安全恢复时启用「恢复执行」，绝不假装存在单成员重试；未上报 API 账单时统一显示 `未知`。
5. **验收条件**：后续补齐安全单任务重试接口与可选账单回传后，前端可直接对接现有失败横幅与遥测 KPI 槽位。

## 3. 验收与部署记录

- 定向单元测试：`node --test --test-concurrency=2 test/mas-organization-adapter.test.js test/mas-studio.test.js test/mas-planner.test.js test/settings-models-bundle.test.js test/workbench-window.test.js` **44/44 通过**（含新增 `batch` 原子更新与校验回滚回归、正式代码零 mock keychain 守卫与空 `HOME` 隔离 Electron `safeStorage` 闭环）。
- 隔离真实 Electron 验收（临时 `HOME` + 测试专用 mock keychain，零真实钥匙串访问、零付费调用）：覆盖单一新项目草稿、未修改模板直切、创建模式零空节点、API 权限不静默开关与内联提示、编辑态事务化保存、统一遥测中心多粒度/未知口径/返回画布零位移、旧 Workspace 启动项移除及深浅色中英文视觉截图对照，零控制台与 preload 报错。
- 正式 Mac App 部署：`npm run deploy:mac` 沿用 `Character OS Local Development` 签名安装并启动 `/Applications/Character OS.app`（CDHash `5cfd10c70a674eeae6acdfc01847b5da197d2093`，designated requirement 未变，4 个 Helper 验签通过，运行 PID `99706`，`http://127.0.0.1:23333/state` HTTP 200，用户数据目录完整保留，未将独立原型打入 `app.asar`）。
