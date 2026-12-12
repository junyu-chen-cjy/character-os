# Character OS — Workspace v2.1 Design Handoff

Prototype: `design/mobile-workspace-v2/` — serve statically: `python3 -m http.server 4180 --directory design/mobile-workspace-v2` → http://localhost:4180/
Query params: `?scenario=normal|blocked|low|exhausted|stale|offline`, `?open=1` (all quota pools expanded). The sliders icon in the top bar switches scenarios live.

| File | Role |
|---|---|
| `tokens.css` | **All** design tokens (light/dark, type, space, radius, quota column widths). Port as-is. |
| `styles.css` | Components + responsive rules, token-only. |
| `app.js` | Pure rendering from a view-model + interactions + quota-level logic (§6). Port `level()`, `worst()`, `winRow()`, `hintHtml()` verbatim. |
| `mock-data.js` | **Prototype only.** Defines the view-model contract + scenarios. Do not ship. |

---

## 1. Philosophy
- **Capacity is the product's pulse.** Character OS decides *who works, and for how long*; quota therefore leads the page, ahead of agents and projects.
- **Answer in order**: *Is the machine OK (top bar) → does anything need me (banner) → can I afford work (Quota) → who is doing what (Agents) → how are projects going → what did it cost (Today).*
- **One surface, hairline rows.** Each section is one grouped list with 1px dividers. Only *attention* gets a color-filled block. No per-item cards, no shadows on lists.
- **Color means something.** Healthy = neutral ink. Accent = in motion. Amber = low/waiting. Red = out/unreachable. Green only on the online dot and idle pip.
- **Clients ≠ pools.** Agents are *clients*; quota pools are *shared resources*. They are linked, never merged (§3.2).

## 2. Layout & hierarchy
Mobile order (DOM order is Quota → Projects → Agents → Today; CSS `order` + `display:contents` produce the mobile order):
1. **Top bar (sticky, blurred)** — "Workspace" title; under it the device line `● MacBook Air · synced 8s ago` (so connection state is always visible while scrolling); actions: refresh, scenario (prototype), theme.
2. **Attention banner** — only when blockers exist.
3. **Quota** — four pools, both windows visible (§6), footer *Most headroom* hint.
4. **Agents** — each row ends with a **pool chip** tying it to the pool it currently draws on.
5. **Projects** — Active · n / Done.
6. **Today** — 4 numbers; History in a sheet.
7. **Tab bar** — pill-highlighted active tab; amber badge on Workspace when blockers exist.

Desktop ≥1024: left rail; two columns — **main** (Quota, Projects) | **sticky side** (Agents, Today). Quota stays top-left, the first thing seen.

## 3. Components
### 3.1 Row / Group / Status
`.group` (surface, 1px `--line`, r16, never nested) → `.row` (12/16 padding, inset hairline divider). Title 15/580; sub 12.5 secondary. `.status` = dot/word right-aligned in the title line. `.tag` only for exceptions.

### 3.2 Agent ↔ pool relationship
`agents[].pools = [{id, active?}]`. The row shows **one chip** for the active pool: `● Claude/GPT  5h 46% · Wk 29%` (dot colored by the pool's worst level). Tap → scrolls to the pool, expands it, flashes it (`.flash`). The agent sheet has **Draws on** listing every pool with its windows, marks *Current model*, and states who else shares it ("Shared with …"). Pool detail always says "Shared pool · used by …". Never put quota numbers *inside* an agent as if it owned them — they are always rendered from the pool.

### 3.3 Quota pool (`.pool`)
```
Name                                   [Flag]  ›
5h  ▬▬▬▬▬▬▬▬▬▯▯▯  64%  ↻ 2h 22m
Wk  ▬▬▬▬▬▬▬▬▬▬▬▯  81%  ↻ 4d 3h
```
- `.win` is a fixed 4-column grid: `--win-k 24px | 1fr bar | --col-pct 44px | --col-reset 58px` (52/72 tablet, 52/76 desktop; 40/54 at ≤374px). Columns are identical in every pool so percentages and resets align on shared verticals. % is right-aligned with tabular numerals; `%` is a 10.5px muted suffix.
- Bar: 6px, pill, track `--surface-3`. **Notches** encode window length: 5h = 5 segments, weekly = 7, daily = 4 (`--ticks`, a surface-colored repeating gradient over the bar). This is the short/weekly visual distinction without extra labels. Window labels are mono: `5h`, `Wk`, `24h`.
- Reset column shows time remaining with a ↻ glyph; when a window is **Out**, the reset is bold ink — it is the answer to "is it worth waiting?".
- Pool flag pill (only when not ok): *Low* amber, *Almost out* red, *Out* red, *Stale* grey, *No data* grey. The flag reflects the **worst** window.
- Expanded (tap row / Enter / Space; caret rotates, grid-rows animation): per window → name, updated age, **Resets** (clock + countdown), **Capacity est.** (`≈ N of M heavy tasks`), **API equivalent used**, 24h/7d remaining sparkline; then a consequence note and "Shared pool · used by …". Summary rows stay unchanged — expanding only appends.
- **Footer hint** (computed, not a control): *Most headroom — Codex 64 · 81%*; or *No agent has headroom — Antigravity back in 3d 1h*; or *Device offline — nothing can be assigned*; or *Quota data is unverified*. Agents with stale/unknown quota are excluded from the "most headroom" choice.

### 3.4 Others
Phases bar (N segments from `steps[]`, not fixed at 4), Segmented control, Buttons (`.btn`, `.primary`, `.block` 44px), Attention, Sheet, Toast, Timeline, Steps, File row, Sparkline, Tab bar/rail.

## 4. Design tokens
See `tokens.css`. Type: system stack, `font-feature-settings:"tnum"` on `.num`; sizes 11/12.5/14/15/17/20/28. Space 4pt (4–40). Radius 6/10/16/pill, sheet 20. Motion 220ms / sheet 320ms / bar grow 700ms. Light bg `#f5f5f3`, dark bg `#0d0e10`; semantic colors each with a `-soft` tint; healthy bar fill = `--bar-fill` (ink). Theme via `data-theme` on `<html>`, falls back to `prefers-color-scheme`; `theme-color` meta updates.
Icons: one family — 24px grid, 1.6 stroke, round caps/joins (`ic()` helper in `app.js`). Sizes 16 (chevrons, close), 20 (actions), 22 (tab bar).

## 5. Responsive
| Width | Behavior |
|---|---|
| ≤374 | gutter 14, narrower % / reset columns, hero numbers 25px |
| 375–699 | single column, tab bar, bottom sheet (drag handle, drag-to-dismiss >100px) |
| 700–1023 | gutter 28, wider columns, Today 4×1, centered 560px sheet |
| ≥1024 | rail 220px, 2 columns `1.4fr / 1fr`, sticky side column, 440px right drawer |
Safe areas: top bar pads `env(safe-area-inset-top)`; tab bar and sheet body pad `env(safe-area-inset-bottom)`; page bottom padding = tab bar + 28px. `viewport-fit=cover` required.

## 6. Quota semantics (non-negotiable)
Bars **always show remaining**; 100% full, 0% empty; the section caption reads "Remaining · resets in".
| Level | Condition | Bar | Number | Flag |
|---|---|---|---|---|
| ok | >20 | ink | ink | — |
| low | 6–20 | amber | amber | Low |
| critical | 1–5 | red | red | Almost out |
| empty | 0 | empty track | red; reset bold | Out |
| stale | `updatedAgoMin` > 30 | hatched, 40% | grey | Stale |
| unknown | `remaining == null` | dashed track | "—" | No data |
Severity order for the pool flag: empty > critical > unknown/stale > low > ok. Thresholds (20 / 5 / 30 min) are constants — confirm before changing. A pool has 1–N windows (Gemini Chat: one daily; others 5h + weekly); never hide a window by default.

## 7. Interactions
- Quota row toggles (multiple may be open); chip → scroll + expand + flash.
- Agent row → sheet (status, model, reasoning, task, **Draws on**, activity, Open project). Project row → sheet (status, resume countdown, stage stepper). Done project → deliverables. Attention → Approve/Deny. Today → History sheet.
- Sheet closes via ✕, scrim, Esc, or dragging down (mobile). Focus moves into the sheet and is restored; closed sheet is `visibility:hidden` (out of the a11y tree).
- Offline: agents *Offline* + dimmed, projects *Paused*, telemetry dimmed, red banner, sync text becomes "offline · last seen …".
- Waiting-for-quota projects show `resumes in X` computed from the pool's exhausted window (`projects[].waitingOn = poolId`).
- Bars grow from 0 on every render (entrance); disabled under `prefers-reduced-motion`.

## 8. Details that must survive
1. Quota is first on mobile and top-left on desktop.
2. Both windows visible without expanding; fixed columns; right-aligned tabular %.
3. Notched bars (5/7/4 segments); neutral healthy bars; 6px height even at 0%.
4. Pool chip on every agent; pool numbers come from the pool, never copied.
5. Device/connection state lives in the sticky top bar.
6. Pill-style active tab; consistent 1.6-stroke icons.
7. Only attention is tinted; pool flags only when abnormal; project tags only for non-running states.
8. Pulsing dot only for *working*. Sentence-case 12.5px section headers.

## 9. Data contract & wiring
Mock lives only in `mock-data.js`. Production builds the same view-model and calls `render()` (replace `MOCK.build` in `setScenario`; delete `#proto`, scenario menu, `?scenario`/`?open`). **Escape all strings** before HTML insertion. Approve/Deny, Refresh, downloads, "Discuss in Chat" are `toast()` stubs. Compute `*AgoMin` / `resetsInMin` from timestamps on each tick.
```
device:   { id,name,status: online|degraded|offline, link: connected|reconnecting|disconnected, syncedAgoSec, blockers:[{id,kind:approval|quota|auth,title,detail,agent,project}] }
quota[]:  { id,name,short,sub,clients[],updatedAgoMin, windows:[{key:"5h"|"wk"|"day", remaining:0-100|null, resetsInMin, updatedAgoMin, capTotal, usedApi, trend[24]}] }
agents[]: { id,name,glyph,state: working|idle|waiting|offline|unknown, model,effort,task,project,waitingReason,
            pools:[{id,active?}], activity:[{agoMin,text,sub}],  /* optional future: role, parentId, device */ }
projects: { active:[{id,name,agent,status: running|queued|waiting_quota|waiting_approval|paused, phase, waitingOn?:poolId, summary, updatedAgoMin, steps:[{name,state: done|now|hold|todo,note}]}],
            done:[{id,name,doneAgo,summary,files:[{name,kind,size}]}] }
telemetry:{ tokensToday,tokensDeltaPct,apiValue,cacheHit,speed,speedSeries[],history:[{d,v}],byAgent:[{name,pct}] }
```
Note: `capTotal`/capacity estimate and `usedApi` are secondary-detail fields; show "—" if unavailable.

## 10. Extensibility for the multi-agent future (design only — nothing built)
The components are data-driven lists; nothing is hard-coded to two agents.
- **Many agents**: `agents[]` can be any length. Beyond ~6, group by `role`/`device` with sticky sub-headers inside the same `.group`, and collapse idle agents into one "Idle · 4" row. Row already supports optional `role` (small caption beside the name) and `device` (after the model line).
- **Org structure**: add `parentId`; render as indented rows (16px per level, hairline connector) in the Agents section, or a dedicated tree sheet. The **chip** and **status** columns stay unchanged so the hierarchy only adds indentation.
- **Task graph**: `projects[].steps[]` is already a generic ordered list; extend a step with `dependsOn[]`, `agentId`, `children[]`. Phase bar becomes a segmented progress over leaf tasks; the project sheet's vertical stepper becomes an indented task tree with blocked-by chips. Parallel branches = sibling nodes under one stage.
- **Agent discussion / collaboration**: reuse `Timeline` as a transcript in the project or agent sheet (speaker glyph + message + structured outcome tag like *Decision*, *Handoff*, *Disagreement*); long threads open as a full sheet. No new visual primitives needed.
- **Multi-device**: top-bar device line becomes a device switcher (`MacBook Air ▾`), with a combined status dot (worst of all). Agents carry `device`; pools stay account-scoped, so a pool's "used by" lists clients across devices.
- Keep the rule: *clients (agents) link to pools; pools never belong to an agent.*

## 11. Reuse for other pages
- **Chat**: Row/Group for conversation and run lists, Sheet for run detail, Attention for approval requests, pool chip under the composer to show the capacity the next message will draw on, mono for model ids.
- **Memory**: Group/Row lists, `.seg` filters, Sheet for entry detail, Timeline for history, Tag for category.
- **Settings**: Group/Row with trailing controls (toggle in the same radius/size language), `.seg` for theme, Sheet for sub-pages, destructive actions as red text rows.
- Shared shell: sticky top bar with status line, pill tab bar/rail, tokens, toast, `.blank-state`.
