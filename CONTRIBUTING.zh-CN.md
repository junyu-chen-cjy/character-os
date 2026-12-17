# 参与 Character OS 开发

[English](CONTRIBUTING.md) · [本地启动](README.zh-CN.md#本地启动) · [产品边界](docs/project/product-independence.md)

基于当前 Character OS 开发分支提交。改动集成前阅读 [AGENTS.md](AGENTS.md)。说明用户可观察到的变化、实际验证和未解决问题。补丁、日志与截图中不要包含私人项目、密钥、提示词或个人路径。安全问题请私下告知维护者。

- 画布、执行驱动、可选桌面伙伴保持独立。复用 MAS Runtime 与能力注册表，保留既有身份、授权与执行回执。
- 新界面从第一版就使用简体中文和英文字典，验证深浅主题与统一窗口。
- 使用隔离配置和受控 Provider，区分真实调用、故障注入及确定性验证。不要消耗其他用户的额度。
- 源码沿用 [AGPL-3.0-only](LICENSE)。资源及依赖需在[资源清单](RESOURCE-NOTICES.md)与[声明](NOTICE.md)中记录来源和再分发依据。
