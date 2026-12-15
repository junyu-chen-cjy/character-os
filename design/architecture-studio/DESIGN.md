# Character OS — Architecture Studio Design Handoff

Location: `design/architecture-studio/`

## 1. Local Preview

Serve statically from the repository root (or open `index.html` directly):

```bash
python3 -m http.server 4190 --bind 127.0.0.1 --directory design/architecture-studio
```

Use the existing preview if port 4190 is already serving this folder. Open the [overview](http://127.0.0.1:4190/), [简体中文画布](http://127.0.0.1:4190/?lang=zh#/canvas/atlas) or [English canvas](http://127.0.0.1:4190/?lang=en#/canvas/atlas). These pages use local mock data.

### Deep-Link & Review Parameters

- **Routes**:
  - `#/overview` — Global multi-project overview, attention queue, and resident role instance matrix
  - `#/canvas/atlas` — **Live** 3-layer hybrid multi-agent organization (`Automatic` run mode)
  - `#/canvas/pulse` — **Planned** architecture with preflight readiness check (`Template` run mode, `Pre-confirm` on)
  - `#/canvas/nimbus` — **Template** blueprint with unbound role slots (`Manual` run mode)
  - `#/runs/atlas` — Historical runs & architecture revision timeline (with **Replay on canvas**)
  - `#/library` — Global Role Library (`Roles`, `Tools`, `Models`)
  - `#/lab` — Architecture Templates & Research Ablation Experiments
- **Query flags**:
  - `?lang=zh` or `?lang=zh-CN` for Simplified Chinese, `?lang=en` for English. Place query flags before the hash.
  - `?theme=light` or `?theme=dark`
  - `?window=standalone` — Standalone macOS window chrome (hides the 5-module rail)
  - `?layout=free&flyout=1#/canvas/atlas` — Free cluster topology with Role Library drawer open
  - `?tab=live` / `?tab=policy` / `?tab=bindings` / `?tab=comms` (on Canvas) or `?tab=tools` / `?tab=models` (on Library) or `?tab=experiments` (on Lab)

---

## 2. File Structure

| File | Responsibility |
|------|----------------|
| `tokens.css` | Single source of truth for typography, 4pt spacing, radii, light/dark neutral surfaces, driver identity accents (`native`, `programmable`, `api`), and relation stroke tokens (`delegate`, `comm`, `own`). |
| `styles.css` | App shell (5-module rail + collapsible Architecture sidebar + standalone window mode), toolbar, segmented controls, tables, sheets, and non-canvas views (`Overview`, `Role Library`, `Templates & Lab`, `Runs`). |
| `canvas.css` | Studio workspace layout: contextual status bar, interactive dot-grid canvas, L1–L3 swimlanes, role & subagent node cards, semantic SVG edge styles, floating tools/legend/minimap, NL diff bar, bottom dock, and right inspector. |
| `icons.js` | Crisp 24px-grid inline SVG icon set (`I(name, size)`). |
| `i18n.js` | Shared English and Simplified Chinese dictionaries, locale resolution, interpolation and mock-data localization. |
| `mock-data.js` | Prototype view-model contract: Drivers, Layers, Models, Tools, reusable Library Roles, 3 representative Projects (`Atlas Research`, `Pulse Launch`, `Nimbus Refactor`), per-driver Control Boundary matrix, Templates, and Experiment matrix. |
| `app.js` | Hash router, shell chrome, Project Switcher popover, macOS creation/editing sheets (`New project`, `New/Edit role`, `Template preview`), and list-first secondary views. |
| `canvas.js` | Imperative pan/zoom/fit canvas engine, `Layers ↔ Free` animated layout morphing, two-tier focus spotlighting, interactive `Connect` mode, Role Library drag/add drawer, 3-intent NL architecture diff preview (`⌘K`), 5-tab Role/Edge/Project Inspector, Comms stream, and historical Replay scrubber. |
| `index.html` | Zero-build static entry point. |

---

## 3. Spatial & Information Architecture

Instead of scattering 12 features into 12 separate pages or cramming everything onto one dashboard, Architecture Studio groups capabilities by **frequency and scope**:

1. **Shell Navigation**:
   - **Module Rail (`52px`)**: Positions `Architecture` as a peer top-level module alongside `Chat`, `Workspace`, `Memory`, and `Settings`. Collapses cleanly when detached into a **Standalone Window** (`?window=standalone`).
   - **Context Sidebar (`232px`, collapsible)**: Separates global assets (`Overview`, `Role Library`, `Templates & Lab`) from per-project workspaces (`Projects → Canvas / Runs`).
2. **Studio Workspace (Canvas-centric 4-zone workbench)**:
   - **Top Toolbar (`46px`)**: Project switcher breadcrumb + `rev N` badge · centered `Template | Planned | Live` architecture state switcher · right-side `Run Mode` (`Automatic | Template | Manual` + `Pre-confirm`), pending live-checkpoint counter, primary run control, Inspector toggle, window detach, and theme toggle.
   - **Contextual Sub-bar (`32px`, conditional)**: Appears beneath the toolbar *only* when viewing non-live states (`Template` slot mode, `Planned` preflight readiness warning), `Replay` read-only snapshots, or active `Connect` mode — preventing floating HUD collisions on the canvas.
   - **Architecture Canvas (center)**:
     - Top-left: `Layers | Free` layout switcher, interactive `Connect` link tool, `+ Role` library drawer.
     - Top-right: Clickable semantic relation legend (`Delegation`, `Channel`, `Subagent`) + Zoom / Fit (`F`) / auto-hiding Minimap.
     - Bottom-center: Natural-language architecture bar (`⌘K`) with live ghost-node / ghost-edge / model-patch diff preview on the canvas before committing a new `rev`.
   - **Bottom Dock (`192px` open / `36px` live ticker)**: Unified home for time-ordered **Comms** (hover/click any message to trace its edge on the canvas) and **Historical Replay** (timeline scrubber with color-coded event ticks and `rev` flags).
   - **Right Property Inspector (`344px`, collapsible)**: Context-sensitive for **Project** (deselected), **Relation Edge** (`Delegation` vs `Channel` vs `Subagent`), or **Role Instance** (`Overview`, `Bindings`, `Policy`, `Comms`, `Live`).

---

## 4. Core Product Semantics Encoded Visually

- **Layer × Driver Orthogonality**:
  - **Layers (`L1` Global Cognition, `L2` Cognition & Discussion, `L3` Execution)** are encoded by *spatial position* (horizontal swimlanes in `Layers` view + `L1/L2/L3` monospace prefix).
  - **Drivers (`Native`, `Programmable`, `API`)** are encoded by *identity badge & subtle chromatic glyph* (neutral slate terminal for Native + host CLI chip, magenta code glyph for Programmable, cyan plug glyph for API) — never conflated with runtime health colors (green/amber/red).
- **Library Definition vs. Project-Isolated Instance**:
  - `Role Library` edits versioned definitions (`v4 → v5`). Adding or pinning a resident role creates an isolated project instance (`atlas/chief` vs `pulse/chief`) with separate context %, working memory notes, and native CLI session ID — surfaced both in the `Overview` Resident Role Matrix and the Inspector’s `Project-isolated state` block.
- **Five Distinct Relationship & Binding Grammars**:
  - **Tool Binding** & **Model Binding** stay *inside* the role card footer and `Bindings` tab (capability attachment, never drawn as cluttering graph nodes).
  - **Task Delegation**: Solid directional curve + filled arrowhead (`───▸`).
  - **Peer Channel**: Indigo dashed curve + open chevrons (`╌╌╌▸`).
  - **Subagent Ownership**: Muted dotted curve + origin dot (`•┈┈`) leading to compact pill subagent nodes (`harvest · SES`) whose lifecycle and budget belong strictly to their parent role.
- **Explicit Driver Control Boundaries (`Policy` & `Live` tabs)**:
  - Every control surface (`Observe activity`, `Send guidance`, `Restrict tools`, `Enforce budget`, `Switch model live`, `Pause / resume`, `Open native session`) carries an explicit capability badge:
    - **Enforced** (solid green): Hard harness guarantee (`Programmable` & `API` roles, plus `Open native session` on `Native`).
    - **Advisory** (half-filled amber): Turn-boundary nudge or hook request (`Native` guidance, pause, tool policy).
    - **Observe only** (bullseye): Log/hook metering without mid-turn kill (`Native` budget).
    - **Unavailable** (dashed circle): Cannot hot-swap mid-session (`Native` live model switch; non-native `Open native session`).

---

## 5. Phase 8 product integration

The signed desktop app opens `src/architecture-studio/index.html` from Chat Studio, the pet menu or `--open-architecture`. It shares this directory’s layout and canvas CSS, icons, tokens and locale runtime. The product loads `src/architecture-studio/locale.js` for extra strings. Add English and Simplified Chinese keys together from the first implementation of each new view.

- The main process owns project state. `src/architecture-window.js` validates the sender and forwards actions to `src/mas/studio-control.js`. The renderer owns local view choices such as zoom, selection and free-layout coordinates. The product never imports `mock-data.js`.
- Planned edits and template or library pulls show a versioned diff. Live nodes resolve to actual instance IDs. The inspector displays the pinned revision. Revocations and tighter budgets apply to subsequent calls. Read-only replay uses stored events. Never present pending delivery as a provider receipt.
- Project context, allowed files, sessions and memory stay out of library publishing. Chat can query shared metadata only after project-level opt-in. Native capabilities must show enforcement limits.
- Use the repeatable tour to teach role creation, binding, communication and intervention. `tutorial.js` runs on the prototype in a separate memory-only partition with no privileged preload. Keep the simulation label visible throughout.
- [Phase 8 engineering notes](../../docs/project/mas-runtime-phase-8.md) describe the available commands, verification and limits.

### Remaining design targets

The following original design targets continue to guide later releases.

- Extend live coverage to the remaining experiment and advanced organization views. Keep prototype data confined to the tour.
- Wire **Native Session Deep-Link** (`opennative`) to Character OS terminal/IDE focus & session launcher (`app`, `projectPath`, `sessionId`).
- Connect **Pending Live Edits** (`CV.pending`) to the runtime’s turn/step checkpoint barrier so mid-run topology, model, permission, and budget edits commit atomically as new architecture revisions.
- Expand `.handoff` placeholders in `Role Library → Tools / Models`, `Runs → Compare`, and `Templates & Lab → Experiments` into live MCP discovery, provider health telemetry, and batch ablation runners.

## 6. Internationalization contract

**All new Character OS interfaces must ship with Simplified Chinese and English together.** Use shared dictionary keys from the first implementation, including tooltips, accessible names, empty states, dialogs and validation feedback. Keep locale selection separate from model, project and agent settings.

- The toolbar’s **中 / EN** button switches immediately. On load, a valid preview query takes priority over the saved `as-lang` preference. Without either, Chinese browser locales select Simplified Chinese and other locales select English. A manual switch saves the choice and updates an existing query without losing the route or other flags. Opening a preview link alone does not change the saved choice. Storage access is optional.
- Load `i18n.js` before mock data and views. `CO.t(key, vars)` resolves the active dictionary, then English, then the key. Keep placeholders identical in both languages. Format whole messages and escape user values at HTML boundaries. Preserve product names, model IDs, paths, tool commands and user-authored text.
- `CO.syncLocaleData()` refreshes built-in fixtures by stable IDs, document language and title. `CO.onLangChange` redraws the shell and active view. `Canvas.refreshLocale()` keeps the graph mounted, including its camera, selection, replay position, draft inputs and proposed changes. Resolve generated edits when displayed. In production, persist event keys and arguments rather than localized labels or prototype callbacks.
- Keep node geometry stable. Allow two lines for role subtitles and wrap communication text, experiment descriptions and run notes. Size toolbar and legend controls against the available panel width. Verify both languages with the inspector open and the sidebar expanded or collapsed.
- Review covered the overview, three canvas states, inspector tabs, communication and replay, role library, templates, experiments, runs and creation dialogs in isolated Chromium. Recheck dictionary key and placeholder parity whenever copy changes.
