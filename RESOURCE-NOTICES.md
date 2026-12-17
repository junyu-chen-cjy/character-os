# Character OS · 代码与资源清单

2026-12-17 · Phase 9.6。Character OS 基于 [Clawd on Desk](https://github.com/rullerzhou-afk/clawd-on-desk) 修改。上游作者 rullerzhou-afk（鹿鹿）及其他贡献者的版权与署名保留。产品入口、组织运行与治理、工作台和可选桌面伙伴均有修改。源代码依 [GNU AGPL-3.0-only](LICENSE) 提供，无担保。仓库分支 [feature/character-mas-runtime-v1](https://github.com/junyu-chen-cjy/character-os/tree/feature/character-mas-runtime-v1) 保留原始历史。请按实际构建版本定位对应源码。

| 对象 | 来源和权利依据 | 本版本处理 |
|---|---|---|
| 事件桥、集成、监控、窗口、权限、主题加载等源码 | 上游及贡献者，[LICENSE](LICENSE) | 继续沿用，保留变更记录及声明 |
| Orbit | 本次为 Character OS 编写的几何 SVG 和主题定义，见 [theme.json](themes/orbit/theme.json) | 唯一随包角色。沿用 theme schema v1、状态文件映射、命中区域及反应接口 |
| 应用、Dock、托盘、ICO | [项目程序化图标生成器](scripts/generate-character-os-icon.js)，不读取旧画稿 | 逐项打包，两个旧尺寸路径指向重新生成的图标，图形权利单独保留 |
| Clawd 及相关动画、截图、图标 | Anthropic 角色的非官方同人作品，受 [assets/LICENSE](assets/LICENSE) 限制 | 保留历史来源，排除打包及默认展示。上游原应用个人使用例外不作为本衍生版本的分发授权 |
| Calico、Cloudling、配件、历史主题、音效与其他画师文件 | 上游作者及各权利人，详见 [NOTICE](NOTICE.md) | 未确认可分发的内容排除。保留旧设置，未下载或代授权第三方主题 |
| 代理标识、Fluent Emoji、音效 | 两个回退 PNG 标注 CC0，Fluent Emoji 部分 MIT。LobeHub、Freesound 与其他来源分别见 NOTICE | 统一排除旧图标和旧素材，不以局部许可覆盖整个复合作品 |
| Orbit 提示音 | scripts/generate-orbit-tones.js 合成的短正弦音 | 仅这两个 WAV 随包，由桌宠渲染器播放 |
| 用户导入 | 使用者自行取得相应权利 | 本地加载，不随安装包再分发 |
| Electron、Chromium、npm 依赖 | [lockfile](package-lock.json)、[NOTICE](NOTICE.md)、[额度相关声明](THIRD_PARTY_QUOTA.md)、[Cua 与 UniFFI](src/computer-use/THIRD-PARTY-NOTICES.md) | 构建时汇集生产依赖声明至 Resources/Character-OS-dependencies.txt，另附 notices/electron/。可选平台包以实际构建为准 |

## 分发前检查

- 保留适用的版权、许可、免责声明、修改日期和用户可见的法律提示。发布二进制时按许可证提供相应版本完整对应源码、构建脚本及所需安装信息。向远程用户提供修改版交互服务时，按 AGPL 第 13 条在交互界面显著提供免费获取对应源码的途径。
- 历史资源仍存在于继承的公开 Fork 及 Git 历史中。安装包排除不能解决源码归档的独立授权问题。公开发行前需复核源码归档、商标、素材授权、依赖及远程界面的源码入口。当前未发公开安装包。
- 默认不使用上游 Discord 应用 ID 和镜像素材。用户已有自定义 ID 保留。外部主题与网络服务各自受其条款约束。
