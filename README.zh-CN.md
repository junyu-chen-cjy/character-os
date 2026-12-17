# Character OS

[English](README.md) · [产品边界](docs/project/product-independence.md) · [源码学习地图](docs/learning/README.md) · [路线](docs/project/character-os-roadmap.md)

Character OS 是用于设计、运行和治理多智能体组织的桌面应用。核心入口是 **Architecture Studio 架构画布**。在这里可以安排谁负责规划、谁能修改文件、谁独立验收，也能追踪每个分支的资源消耗、交接和成果。核心应用方向是 **Software Factory 软件工厂**。

## 从组织设计到软件验收

- **搭建组织**　在项目中绑定角色并连接依赖。三层组织可以由 L1 统筹目标，L2 规划和独立复核，L3 制作。角色规格、项目内实例和实际执行者分别记录。
- **分配权限**　Native 连接支持的原生会话，Programmable 使用厂商提供的编程接口，API 使用模型及受治理的工具循环。能监控某个客户端不代表可以接管它。实际动作受项目授权、工具策略、厂商能力和预算约束。
- **观察执行**　无依赖任务可以并行。调度器处理共享额度、并发和工作区冲突。用户主动暂停优先于自动唤醒。
- **接续与复验**　持久化任务、执行回执与所有权，确认安全后在授权范围内恢复或更换执行者。外部写入结果不明时保守阻塞。独立审计与确定性验收可以驱动有限返工。

[TaskDesk 实验](docs/project/mas-runtime-phase-9-5-2.md)已验证限定范围内的多文件工程接力。Antigravity 与 Codex 通过 Programmable 集成真实修改工程，协调使用受控本地模型服务，额度中断和缺陷由测试注入。参见[运行证据](docs/project/mas-phase-9-5-2/trace.json)。通用工程无人值守生产、任意客户端对等接管仍有待验证。

## 本地启动

当前是开发分支，主要验证环境为 macOS arm64。使用 `.nvmrc` 指定的 Node.js 24.18.0。

```sh
git clone --branch feature/character-mas-runtime-v1 https://github.com/junyu-chen-cjy/character-os.git
cd character-os
npm ci
npm start
```

首次启动在架构工作台新建项目。已有项目优先恢复上次画布。聊天、工作区、架构、记忆、设置可在同一主窗口切换，按需弹出。**设置 → 通用** 可选择启动页面和启用桌宠。关闭桌宠后保留运行与监控。

打开画布无需模型密钥。启动时会同步已启用的工具集成，实际运行可能消耗订阅额度或 API 费用。运行项目前请检查设置及授权。另见[集成说明](docs/guides/setup-guide.zh-CN.md)、[构建说明](docs/project/release-process.md)和[贡献指南](CONTRIBUTING.zh-CN.md)。

## 来源与许可

2026-12-17 修改。继承自 rullerzhou-afk 与贡献者的 [Clawd on Desk](https://github.com/rullerzhou-afk/clawd-on-desk)。源码沿用 [GNU AGPL-3.0-only](LICENSE)，不提供担保。旧美术资源有独立限制。应用使用原创 Orbit 和程序化图标。请查阅[资源授权清单](RESOURCE-NOTICES.md)、[第三方与上游声明](NOTICE.md)及[额度组件声明](THIRD_PARTY_QUOTA.md)。
