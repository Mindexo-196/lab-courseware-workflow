# Changelog

All notable changes to `courseware-workflow` are documented in this file.

## [Unreleased]

- Added Tier-2 **Opik compliance** (zero extra runtime dependencies, offline-first with optional native `fetch` upload):
  - Extended `schemas/live.schema.json` with `opik` (`trace_id` UUIDv7, `thread_id`, hierarchical `spans[]`, `feedback_scores[]`) and OpenAI-compatible `usage` keys (`prompt_tokens`, `completion_tokens`, `model`, `provider`, `estimated_cost_usd`).
  - Added `scripts/opik-adapter.mjs`, `schemas/opik-dataset.schema.json`, `tests/datasets/static-benchmark.json`, and `scripts/test-opik.mjs` (wired into `.github/workflows/verify.yml`).
  - Instrumented `scripts/cli.mjs` across all lifecycle phases, added `cli.mjs opik-export`, and enabled automatic `opik-trace_<slug>.json` export during `deliver`.
  - Upgraded `scripts/eval-metrics.mjs` with `--dataset` Opik Experiment execution (`opik/experiment/v1`).
- Sanitized `scripts/check-static.mjs` JSON output to emit portable relative `path` values instead of local absolute paths.
- Codified natural ~70% vertical fill and wide-aspect split-chart rules in `cst/SPEC.md` based on multi-round Opik Trace feedback analysis (`CS-06`).
- Expanded negative static-redline fixtures (`NEG-02`–`NEG-04`) to validate broader rule recall (`remote_runtime_asset`, `inline_style`, `bitmap_stage_scaling`, `insufficient_linked_components`, `interactive_widget_contract`).

## [3.2.1] - Baseline Release

- Replaced the experimental Swiss Technical Blueprint lab styling with a **Lab-Adapted M2 Precision Instrument** five-zone `.lab` stage that matches the outer mint-sage Lab theme (`--inst-bg: #eef4f1`, `--inst-surface: #f7fbf9`, `--inst-lcd-bg: #10251f` with `#5ee6b8` / `#e8ff6b` / `#f08a6c` status readouts).
- Softened borders and corners across the interactive stage (`0.75px` hairline strokes `--inst-bw`, subtle opacity `.08`/`.14`, layered `10px–12px` outer / `6px–8px` control radii).
- Added built-in instrument lab primitives (`.lab-canvas-head`, `.lab-svg-wrap`, `.lab-canvas-foot`, `.lab-drawer-card`, `.state-grid`, `.code-steps`, `.status-badge`) directly into `cst/TEMPLATE.html`.

## [3.2.0]

- Upgraded the five-zone `.lab` stage to a **Lab-Adapted M2 Precision Instrument** design (`2px–3px` crisp corners, `1px` structural lines, `#eef4f1` mint-sage chassis, `#f7fbf9` modules, `#10251f` deep-pine recessed LCD readouts with `#5ee6b8` / `#e8ff6b` / `#f08a6c` status tones), keeping 100% color harmony with the outer Lab mint-sage theme.
- Added built-in `CW.onLangChange`, native `[data-lang-zh][data-lang-en]` SVG/HTML sync, dual-tab quiz (`[data-quiz-tabs]`), scenario decision picker (`[data-scenario-picker]`), and built-in instrument lab parts (`.lab-canvas-head`, `.lab-svg-wrap`, `.lab-canvas-foot`, `.lab-drawer-card`, `.state-grid`, `.code-steps`, `.status-badge`) to `cst/TEMPLATE.html`.
- Added SPEC 4.4 (bilingual purity, display-weight rule, beginner three-part explanations, standard lab parts, anti-false-positive browser assertions, optional visual presets).
- Fixed bilingual CSS specificity without `!important` and removed duplicate `@keyframes cwTextFadeIn`.
- Hardened `scripts/check-static.mjs` with `vm.Script` inline JS syntax validation, comment-stripped `!important` detection, paired `data-lang-zh`/`data-lang-en` enforcement, and invalid `stroke-dasharray="true|false"` blocking; added explicit `--force` / `--report` hints in `scripts/cli.mjs`.

## [3.1.0]

- Distilled benchmark conceptual & interactive courseware layouts directly into `cst/TEMPLATE.html` (problem chain, five-zone Lab stage with collapsible drawer, English auto-tightening, desktop full-height `:has(...)` lock, and `1020px`/`760px` responsive breakpoints).
- Eliminated legacy bitmap `.stage` scaling blur by enforcing container-query vector scaling (`container-type: size` + `--u`) and banning `transform: scale()` on `.stage`/`.slide` and `backdrop-filter` on text-bearing panels.
- Codified page-fill and information-density standards in `cst/SPEC.md` and `cst/CONTENT.md` (single judgment per slide, 3-column annotated layout `1 : 2.5 : 1.7`, `<= 2` `.hl-mark` per slide, `>= 70%` Lab canvas area, dual-booklet split architecture).
- Hardened `scripts/cli.mjs` (per-slide-type slot checks & `style_overrides` selector sandbox) and `scripts/check-static.mjs` (static redline gates across both `cheerio` and zero-dependency `builtin` engines).
- Updated `README.md`, schemas (`live.schema.json`, `memory.schema.json`), and release packaging to `3.1.0`.

## [3.0.0]

- Rebuilt skill architecture around CST single-source-of-truth (`cst/CONTENT.md`, `cst/SPEC.md`, `cst/TEMPLATE.html`) and unified closed-loop `live.json` / `memory.json` state machine (`scripts/cli.mjs`).
- Added built-in zero-dependency validation fallbacks in `scripts/cli.mjs` and `scripts/check-static.mjs`, plus `scripts/verify-package.mjs` manifest verification.
- Consolidated PPTX export/import (`scripts/pptx.mjs`) and copy-on-write `--source-html` workflow.
