# Character OS

[简体中文](README.zh-CN.md) · [Architecture](docs/project/product-independence.md) · [Source map](docs/learning/README.md) · [License](LICENSE)

Character OS is a desktop runtime for designing, running and governing multi-agent organizations. Start in **Architecture Studio**, draw a team, define what each role may do, then follow tasks, evidence and handoffs as the team works. **Software Factory** is the first application of this model.

## From a canvas to a verified change

1. **Design the organization.** Create a project, bind roles and connect dependencies. A three-level team can use L1 for coordination, L2 for planning and independent review, and L3 for implementation. Role specifications, project instances and actual executors have separate identities.
2. **Choose execution boundaries.** Native connects to supported client sessions. Programmable uses provider tooling and SDKs. API drives a model and governed tool loop. Available actions depend on the provider, grants and project. A monitoring integration alone cannot execute work.
3. **Follow the run.** Independent branches can run concurrently. The scheduler accounts for shared quota pools, concurrency, budgets and workspace contention. A user pause takes precedence over resource recovery.
4. **Recover and verify.** Durable records retain task dependencies, receipts and ownership. An authorized successor can take over from a confirmed safe point. Uncertain external writes remain blocked. Review and deterministic acceptance remain separate from an executor’s success report.

[TaskDesk](docs/project/mas-runtime-phase-9-5-2.md) demonstrates a bounded multi-file workflow. Antigravity and Codex performed real engineering work through programmable integrations. Coordination used a controlled local model service. An injected failure and defect exercised handoff and rework. [Run evidence](docs/project/mas-phase-9-5-2/trace.json) documents the boundary. General-purpose unattended software production and interchangeable desktop clients remain research goals.

## Run locally

Development branch, macOS arm64 reference environment. Use Node.js 24.18.0 as pinned in `.nvmrc`.

```sh
git clone --branch feature/character-mas-runtime-v1 https://github.com/junyu-chen-cjy/character-os.git
cd character-os
npm ci
npm start
```

Opening the canvas needs no model key. Startup may synchronize enabled coding-tool integrations. Check Settings before running a project. Model and tool use can consume your provider allowance or incur charges. [Setup and integration details](docs/guides/setup-guide.md).

Architecture restores the last available project canvas. A fresh profile starts with **New project**. Chat, Workspace, Architecture, Memory and Settings share one window and can be popped out. In **Settings → General**, choose a launch page or turn on **Desktop Companion**. Turning it off leaves monitoring and project execution running.

This branch is a development build. [Build notes](docs/project/release-process.md) · [Roadmap](docs/project/character-os-roadmap.md) · [Contributing](CONTRIBUTING.md)

## Origin and rights

Modified 2026-12-17. Derived from [Clawd on Desk](https://github.com/rullerzhou-afk/clawd-on-desk) by rullerzhou-afk and contributors. Source code remains under [GNU AGPL-3.0-only](LICENSE), without warranty. Historical artwork has separate restrictions. Character OS packages its own Orbit companion and application icons. Read [resource boundaries](RESOURCE-NOTICES.md), [upstream and third-party notices](NOTICE.md) and [quota credits](THIRD_PARTY_QUOTA.md) before redistribution.
