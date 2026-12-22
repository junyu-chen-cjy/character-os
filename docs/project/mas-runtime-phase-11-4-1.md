# Phase 11.4.1 — Agent 原生能力继承与去限制化重构

- 分支：`feature/character-mas-runtime-v1`
- 基线：`071fb3a4`（Phase 11.4）
- 回滚基线：`8742845d`

## 1. 架构纠偏原则

Character OS 定位为多智能体的**组织、通信、调度、监督、恢复与成果交付平台**，而非在成熟 Agent（Codex / Antigravity / API Harness）外围强加人工限制的权限管理平台。本轮正式撤销此前关于角色级工具权限胶囊、角色调用次数预算、项目调用次数预算、人为子代理开关及强制文件授权的限制性设计，改为**最大程度继承 Agent 原生能力与真实订阅/账户额度机制**。

## 2. 已删除的人工限制与真实故障根因

通过只读核查用户本机 `studio.sqlite` 与完整调用链追踪，定位并清除了以下全部人工限制源：

| 故障/限制类别 | 真实根因位置 | 去限制化重构 |
|---|---|---|
| 角色级四项权限胶囊与整个「高级设置」 | `src/architecture-studio/member.js`、`library.js`、`studio.js` 与 `design/org-studio/canvas.js` | 正式应用与原型同步删除读取/编辑/命令/联网胶囊、整个高级设置区域（含子代理开关、角色调用预算、汇报对象）与项目设置中的 `apiCalls` 输入框；角色检查器仅保留 `AI → 模型 → 推理强度滑条 → 名称 → 职责 → 可展开 Prompt → 必要操作` |
| 角色最多调用 6 次（`PROVIDER_BUDGET_OVERRUN` / `ROLE_BUDGET`） | `src/mas/production-library.js:41` 将预置/历史 `card.calls = 6` 直接注入 `agentSpec.resourceBudget.calls`；`src/mas/hybrid-organization.js:143,147,192` 按 `card.calls` 与 `units * 4` 截断分配 | 解除 `card.calls` 与 `card.managed` 对角色与模板的截断，`roleSpec()` / `hybrid-organization.js` / `domain.js` 提升至防死循环工程护栏（单运行 256 次调用 / 24 轮默认上限 / 10M cost），正常长任务（实测 9–10 轮）顺畅执行 |
| 多成员组织报「可用调用预算不足」（`PROJECT_BUDGET`） | 用户本机历史项目持久化了 `resources.apiCalls: 6`；`organization-adapter.js:319-354`、`resource-scheduler.js:93,253,362,372`、`hybrid-organization.js:437`、`handoff.js:126` 均以 `apiCalls` 作为硬启动与运行中拦截器 | 移除 `organization-adapter.js` 中 `remaining < 0` 与 `remaining < calls(r)` 拦截；`resource-scheduler.js` / `hybrid-organization.js` / `handoff.js` 不再以历史 `apiCalls: 6/18` 阻断启动或执行（仅在显式置 `apiCalls === 0` 或 `totalCalls` 时生效），历史项目无缝向后兼容 |
| 无目录普通任务在 Codex / Antigravity 下报 `FILE_SCOPE` / `PERMISSION_SCOPE` / `DISPATCH_FAILED` | （1）`organization-adapter.js:332` 要求 `!!p.root && r.files.length === 1` 才让 `自动` 模式走订阅；（2）`assignment.js:159` 强制 `!task.native.paths.length -> PERMISSION_SCOPE`；（3）`hybrid-organization.js:645` 对空 `paths` 调用 `handoff.evidence(projectId)` 触发 `ENOENT`；（4）`programmable.js:210` 对临时无目录工作区调用 `git rev-parse` 抛错；（5）`handoff.js:132` 拒绝对无文件外部任务交接 | 全链路清除非写源码任务的强制文件/目录/Git 绑定：`自动` 模式对所有普通任务均遵循 Subscription First；无本地目录时外部任务以独立临时目录为启动上下文，不再调用 `git rev-parse` 或 `handoff.evidence`，也不再强塞「禁止联网/工具」提示词 |
| 长模型输出被截断或丢失（>16,000 字符） | `api-harness.js` 仅截断发布 `15900` 字；`programmable.js:173` 在 `4001` 字处硬切 `receipt.body` | `src/mas/store.js` 新增持久化 `mas_outputs` 表（`saveOutput` / `readOutput`）；`api-harness.js` 与 `programmable.js` 将完整原始输出无损落盘并写入 `fullOutputId` / `fullLength` 引用；黑板保留安全摘要，`studio-control.js` `buildRunSummary()` 自动读取完整持久化输出（实测 18,772 字 100% 无损读取） |

## 3. 保留的真实边界与工程保护

- **原生与系统安全边界**：不绕过厂商沙箱与操作系统权限；真实源码写任务（`sourceWrite`）仍保留隔离工作副本、目录越界检查、宿主审批与校验。
- **真实订阅额度与消费保护**：Codex / Antigravity 真实额度池检测、`POOL_EMPTY` 等待与重置恢复、自动模式 Subscription First（订阅耗尽时不静默消费付费 API，弹出明确授权确认）、全局 API 凭据安全存储与消费统计全部保留；绝不自动开启 AI Credit overages。
- **运行期工程治理**：保留防死循环保护（`maxIdenticalCalls` 重复工具调用拦截、有界重试、工程轮次护栏）、SQLite WAL 事务持久快照、并发租约、乐观版本锁、暂停/取消/恢复、DAG 环检测与独立审计机制。

## 4. 验收记录

- **定向自动化测试（受控响应）**：
  - `mas-organization-adapter` + `mas-planner` + `mas-hybrid` + `settings-models-bundle` + `workbench-window`：**61 / 61 通过**（覆盖 10 轮持续任务、>18,000 字无损 `mas_outputs` 持久化读取、历史 `apiCalls=6` 项目向后兼容、无目录单 Codex/Antigravity/API 运行、6 成员软件工厂 API 切换、mock keychain 零泄露）。
  - `mas-studio` + `mas-api-harness` + `mas-resource-scheduler`：**47 / 47 通过**（覆盖真实额度池耗尽等待与恢复、重试节流、跨重启幂等与安全边界）。
- **隔离真实 Electron 验收**（测试专用 `enableTestMockKeychain(app)` + 临时 `HOME`，零触碰真实钥匙串）：
  - 验证正式应用角色检查器、角色库详情与原型检查器均零权限胶囊、零高级设置；项目设置无人工调用预算输入框；无目录单 Antigravity、单 Codex 与单 API（9 轮调用 + 18,772 字完整输出）均首次点击直接启动并完成，零控制台错误。
- **真实厂商线上模型验收状态**：本轮遵守未授权不触发付费调用、不开启 AI Credit overages 的约束，全部自动化与 Electron 验收均采用受控响应，**真实线上厂商模型调用待你在授权额度内实机验证**。

## 5. 正式部署记录

- 命令：`npm run deploy:mac`
- 签名身份：`Character OS Local Development`（`6CD2596CC0D6A6989A634057A007F427EED6FE60`），macOS designated requirement 未变更
- CDHash：`2b9e98465570d6802ab4672bdab1d812919adf67`
- Helpers 验签：4 / 4 通过
- 运行状态：PID `8756`，`http://127.0.0.1:23333/state` -> HTTP `200`
- 用户数据完整性：`chat/model.json` 与 `chat/history.json` SHA-256 部署前后一致

