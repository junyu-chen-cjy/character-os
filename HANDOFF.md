# Character OS · Agent Orchestrator v1

分支 `feature/agent-orchestrator-v1`，最新功能提交 `9aca5d16`。本文另有交接提交。

- `be00fb68`：输入框旁的模型选择器，清晰的配置管理、默认模型和连接测试。
- `d27b652e`：用项目目录打开 Codex 桌面草稿，从真实项目选择器核实归属。
- `e30b5808`：Codex 模型弹层、Antigravity 模型子菜单、投递前回读与前台焦点保障。
- `9aca5d16`：历史 Codex 线程调档修复和正式指令浮窗重开入口验收。

## 实机验收

| 范围 | 结果 |
| --- | --- |
| Codex 新会话 | 在 `character-os` 项目打开空白草稿，从 GPT-6 Luna 切换到 GPT-5.6 Luna Low。经用户确认发送一次，真实回复为 `MODEL_SWITCH_OK`。官方线程记录确认了项目目录、桌面来源、模型和档位，正式线程 `01a222f8-2dd6-7790-bfda-59f7085c117e` |
| Codex 已有线程 | 在上述测试线程按 UUID 重新打开，实机把 Low 改成 Medium，再恢复 Low。明确选择模型或档位时走桌面控件，沿用现有配置的历史线程仍可用官方队列 |
| 独立 Antigravity | 在 `CharacterOS-Orchestrator-Smoke` 项目新建草稿，从 Hydrogen Low 切到 Hydrogen Medium，再从原生子菜单选 Carbon High。经用户确认发送一次，关联真实线程 `2d1ec509-4a83-4dbf-a3d0-ac226290d8a8` 并读到 `MODEL_SWITCH_OK` |
| 正式 Character OS 窗口 | 点击输入框旁模型名称可展开列表。用临时本机配置验证了新增、编辑、连接测试、切换、设为默认、重启保留和删除。测试端点核对了请求 Model ID 和默认省略推理参数。临时配置已移除，原配置与已保存密钥保留 |

原生控件受客户端版本、系统前台状态和辅助功能权限约束。无法核实目标、模型或档位时中止发送。Codex 共享 daemon 离线时仍需用客户端原生 Stop。测试连接从模型服务请求最多 16 个输出 token。34 项定向测试通过。
