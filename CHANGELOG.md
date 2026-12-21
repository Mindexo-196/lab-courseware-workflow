# Changelog

## 3.2.0

- Adopted **Swiss Technical Blueprint (Variant 2)** specifically for the **interactive simulation layer** (`.lab` / `.bp-lab` / `.bp-workspace` with archival `#ffffff` drafting paper, `20px` dot grid, Prussian graphite `#0f1b2d`, cobalt `#1b5cff` orthogonal bus pulse, vernier amber `#d97706`), while preserving the classic Lab mint-sage theme for the outer courseware shell and conceptual reading slides.
- Added built-in `CW.sim`, `CW.pulseBus`, `CW.easeOut4`, `CW.onLangChange`, native `[data-lang-zh][data-lang-en]` SVG/HTML sync, dual-tab quiz (`[data-quiz-tabs]`), and scenario decision picker (`[data-scenario-picker]`) to `cst/TEMPLATE.html`.
- Fixed bilingual CSS specificity without `!important` and removed duplicate `@keyframes cwTextFadeIn`.
- Hardened `scripts/check-static.mjs` with `vm.Script` inline JS syntax validation, comment-stripped `!important` detection, and invalid `stroke-dasharray="true|false"` blocking; added explicit `--force` / `--report` hints in `scripts/cli.mjs`.

## 3.1.0

- Distilled benchmark conceptual & interactive courseware layouts directly into `cst/TEMPLATE.html` (problem chain, five-zone Lab stage with collapsible drawer, English auto-tightening, desktop full-height `:has(...)` lock, and `1020px`/`760px` responsive breakpoints).
- Eliminated legacy bitmap `.stage` scaling blur by enforcing container-query vector scaling (`container-type: size` + `--u`) and banning `transform: scale()` on `.stage`/`.slide` and `backdrop-filter` on text-bearing panels.
- Codified page-fill and information-density standards in `cst/SPEC.md` and `cst/CONTENT.md` (single judgment per slide, 3-column annotated layout `1 : 2.5 : 1.7`, ≤2 `.hl-mark` per slide, ≥70% Lab canvas area, dual-booklet split architecture).
- Hardened `scripts/cli.mjs` (per-slide-type slot checks & `style_overrides` selector sandbox) and `scripts/check-static.mjs` (10 static redline gates across both `cheerio` and zero-dependency `builtin` engines).
- Updated `README.md`, schemas (`live.schema.json`, `memory.schema.json`), and release packaging to `3.1.0`.

## 3.0.0

- Rebuilt skill architecture around CST single-source-of-truth (`cst/CONTENT.md`, `cst/SPEC.md`, `cst/TEMPLATE.html`) and unified closed-loop `live.json` / `memory.json` state machine (`scripts/cli.mjs`).
- Added built-in zero-dependency validation fallbacks in `scripts/cli.mjs` and `scripts/check-static.mjs`, plus `scripts/verify-package.mjs` manifest verification.
- Consolidated PPTX export/import (`scripts/pptx.mjs`) and copy-on-write `--source-html` workflow.

## 1.0.2

- Replace personally identifying example metadata with a generic contributor.
- Clarify the Main-Agent-first cover subtitle.
- Extend privacy checks for student identifiers in member metadata.

## 1.0.1

- 将可编辑 Skill、插件模板、构建脚本和发布产物分层。
- 插件中的 Skill 副本改为构建时生成，不再维护第二份源码。
- 发布、manifest 和回归测试脚本移出用户安装的 Workflow 运行时。
- 新增统一发布入口 `scripts/release.mjs`，默认执行临时目录验收。
- 清除本地路径、个人署名、会话工作痕迹和账号专用集成说明。
- 增加公开仓库隐私检查与 GitHub Actions 验收。

## 1.0.0

- 发行版本号重置为 1.0.0。
- 发布许可证确定为 MIT。
- 增加第三方内容与生成课件权利的边界说明。
- 发布形式、运行时、CST 三件套和兼容入口与 3.6.0 发布候选一致。
