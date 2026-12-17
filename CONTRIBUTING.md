# Contributing to Character OS

[简体中文](CONTRIBUTING.zh-CN.md) · [Run locally](README.md#run-locally) · [Product boundaries](docs/project/product-independence.md)

Use the active Character OS branch as the base. Read [AGENTS.md](AGENTS.md) before changing integration behavior. Describe the user-visible change, relevant tests and remaining limitations. Keep private projects, tokens, prompts and personal paths out of patches, logs and screenshots. Report vulnerabilities privately to the maintainer.

- Keep the canvas, drivers and optional companion separate. Reuse the MAS runtime and capability registry. Preserve existing IDs, authorization and durable receipts.
- Localize new surfaces in Simplified Chinese and English from the start. Verify both appearance modes and embedded windows.
- Test with an isolated profile and controlled providers. Label live calls, injected failures and deterministic verification separately. Never spend another user's credits.
- Source contributions follow [AGPL-3.0-only](LICENSE). Record origin and redistribution permission for assets and dependencies in [RESOURCE-NOTICES.md](RESOURCE-NOTICES.md) and [NOTICE.md](NOTICE.md).
