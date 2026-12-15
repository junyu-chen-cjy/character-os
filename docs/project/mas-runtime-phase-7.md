# Phase 7 · API Agent 与模型能力

从 `221b11c9` 接续。普通聊天继续单智能体。MAS 复用相同模型配置和请求适配，Native 与 Programmable 沿用原有授权、回执和预算。

## 同一个模型合同

- [Registry](../../src/model-capabilities.js) 按服务商来源、模型 ID 和协议解析。逐项记录来源和验证状态。工具、JSON 输出、流式和视觉的未知值为 null。JSON 输出支持不保证严格 Schema。只有真实回报能作为运行证据。
- [模型配置](../../src/chat-model-profiles.js) 读取 [DeepSeek 官方目录](https://api-docs.deepseek.com/api/list-models/)，只保留档位、默认值、输入模态和上下文及输出上限。拉取列表时刷新，使用已有解锁凭据的已知 DeepSeek 模型首次发送也在后台刷新一次。当前轮含全部工具续接锁定同一快照，新快照供后续请求和 MAS 绑定使用。发现失败沿用上次快照或内置映射。Anthropic Messages 的元数据不会自动套用到 Chat Completions。
- 缺少元数据时采用明确的[官方模型映射](https://developers.openai.com/api/docs/models/gpt-5.2)。自定义兼容端点在原配置弹窗中声明映射、档位、工具、流式与 JSON 能力，图像输入仍需用户启用。旧自定义配置明确保存的档位只代表该值。未知模型隐藏选择器。旧 `deepseek-chat` 不在此次官方目录中，保留原请求 ID，不按历史响应偷偷换模型。
- [ChatService](../../src/chat-service.js) 按单次请求、会话、模型配置、厂商默认的顺序解析。历史会话中已有的非空合法档位按会话选择保留。新的会话只保存显式覆盖和端点、模型指纹，清空后跟随配置，切换模型重新解析。单次 `send(text, {sessionId, effort})` 不写覆盖。Core API 的 POST messages 与 PATCH model 分别支持单次和会话选择，非法单次值在联网前拒绝。
- [MAS](../../src/mas/configured-model.js) 通过 `bindConfiguredModel({settingsFile, profileId, credentials, effort})` 绑定。传入返回的 model 函数时，Architecture 的 capabilities 可按 profileId 和模型查看该绑定能力。发现结果不升级为已验证的硬保证。派发前重新比对选择、端点、覆盖及能力，变化时拒绝旧绑定。

## 请求和证据

按 [DeepSeek 思考模式](https://api-docs.deepseek.com/guides/thinking_mode/) 映射。未指定档位省略两个字段。none 只发 `thinking.type=disabled`，low、high、max 发 enabled 和原档位的 `reasoning_effort`。流式 `reasoning_content` 只在本轮工具请求上下文拼接和回传。跨轮使用已有可见历史，不持久化原始工具链或思考内容。OpenAI Chat Completions 使用其独立档位和输出上限字段。

每个 HTTP 尝试写入聊天回复的 apiRuns 或 MAS 的 attempt.finished 及派发记录。区分 requestedModel、reportedModel、effortSource、requestedEffort、sentEffort、confirmedEffort 和 providerDefault。未回显保留 null。Studio 消息的模型标记提供详情。用量从已有 Telemetry 解析，同一用量在活动和 Trace 中只作展示，不重复扣预算。仅记录规范化错误和用量，排除请求头、密钥、原始错误体和思考内容。

## ChatGPT 计划推理未接入

[官方本地与开源接入](https://developers.openai.com/siwc/token-sharing-open-source/)有适用条件。正式启用前需按[官方注册和登录流程](https://developers.openai.com/siwc/quickstart)完成应用注册、稳定宿主 ID、回调校验、PKCE、state、nonce、ID Token 验签、刷新和撤销。登录与[推理授权](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)分开，必须获授 `chatgpt.tokens.use.direct`。

[协议适配器](../../src/mas/chatgpt-plan.js) 仅允许可信 OAuth 宿主提供已验证授权和绑定该授权的 Bearer 传输。当前未配置宿主，无注册、授权或实际订阅推理。禁止借用网页、Codex 凭据或自动回落到计费 API。按[模型与推理规范](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)限定官方 GET /v1/models 可见 slug，选择绑定宿主、客户端、用户和工作区。仅支持文本，POST /v1/responses 使用完整数组输入、developer、流式、store=false。按[预览限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)拒绝要求服务端硬输出上限的任务，当前 MAS 有此要求，不能以该通道执行。

## 验收

- 真实只读 GET /models 返回 HTTP 200。deepseek-flash 和 deepseek-v4-pro 都声明 low、high、max，默认 high。Flash 输入为文本和图片，Pro 为文本。none 来自开关映射。未发起付费推理。
- [隔离 Electron 验收](../../test/dev/chat-studio/model-capabilities.cjs) 使用正式渲染器、preload 和主进程，网络使用本地 Mock。验证输入区选择、请求体、默认配置不变、切换、隐藏及手动能力编辑。
- [定向测试](../../test/model-capabilities.test.js) 与聊天、遥测、Core API、手机合同及 MAS 回归共 109 项通过。请求响应、两轮工具续接、订阅授权和错误场景为受控数据。未重复派发 Phase 6 的真实混合任务。
- **Phase 7.2 深化**：API Agent 的完整 14 步自主循环、角色级 Context Manager、五层隔离 Working Memory、多轮工具与四级副作用治理、角色级多配置模型绑定、跨 Driver 子代理异步续接及超步级恢复见 [Phase 7.2 Mature API Agent Harness](mas-runtime-phase-7-2.md) 与受控 HTTP Trace [mas-phase-7-2-harness.trace.json](mas-phase-7-2-harness.trace.json)。
