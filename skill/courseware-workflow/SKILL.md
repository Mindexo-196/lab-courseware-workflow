---
name: courseware-workflow
description: Create, revise, review, and deliver bilingual interactive Lab HTML & PPTX courseware across all disciplines (STEM, humanities, business, CS) with one live JSON and unified CLI/check tools. Main-agent-first; use a subagent only when the user explicitly requests exactly one.
metadata:
  version: "2.0.0"
  compatibility: "Codex, DSH Skill, DeepSeek Harness, Claude/Generic Markdown Agents"
  whenToUse: "当用户要求制作、修改、审查或交付 Lab HTML 课件，或要求恢复、检查本课件工作流时使用。"
---

# Courseware Workflow

User-facing interaction happens in the active conversation interface. The Main Agent runs commands and updates files directly.

## Agent Policy

- Default: the Main Agent performs generation, review, fixes, verification, and delivery.
- Do not spawn subagents automatically; spawn at most one isolated subagent only when explicitly requested by the user.
- Never start a Generator/Reviewer pair or multiple parallel auditors.

## Core Model

Read [references/spec.md](references/spec.md) when design, layout, interaction, diagram, or delivery rules are needed. All HTML output builds from [assets/TEMPLATE.html](assets/TEMPLATE.html) (Lab theme, offline single-file, inline styles).

Keep one task state file (`runs/<task-id>/live.json`) and one compact context-memory file (`runs/<task-id>/memory.json`):
- `memory.json` stores only the current request, compact history, page manifest, content reference/hash, and token usage (never HTML source fields).
- Context recovery order: run `resume` first, use `page` to inspect/edit individual slides, and avoid loading full `live.json` unless building or debugging.

## Workflow Loop & Commands

```text
init → build → (chrome-devtools MCP check) → review → feedback / patch live.deck → ... → approve → deliver
```

Run scripts from the Skill directory:

```text
node scripts/cli.mjs init --live <live.json> --content <source.json> [--source-html <existing.html>] [--task-id <id>]
node scripts/cli.mjs build --live <live.json>
node scripts/cli.mjs review --live <live.json> --input <review-patch.json>
node scripts/cli.mjs feedback --live <live.json> --decision <revise|approve|abort> [--notes <text>]
node scripts/cli.mjs deliver --live <live.json> [--publish <dir>] [--formats html,pptx]
node scripts/cli.mjs export --live <live.json> --format pptx [--shots <dir>] [--output <file.pptx>]
node scripts/cli.mjs import --pptx <file.pptx> --live <live.json> [--task-id <id>]
node scripts/cli.mjs status --live <live.json>
node scripts/cli.mjs usage --live <live.json> --input-tokens <n> [--cached-tokens <n>] [--output-tokens <n>] [--cost-cny <amount>]
node scripts/cli.mjs memory --live <live.json> [--output <memory.json>] [--context-tokens <n>]
node scripts/cli.mjs page --live <live.json> (--page <n>|--slide-id <sN>)
node scripts/cli.mjs resume --live <live.json> [--context-tokens <n>]
```

Static & runtime verification:

```text
node scripts/check.mjs <html-or-dir> [--static-only] [--json]
```

## Browser Verification (`chrome-devtools` MCP)

`cli.mjs build` runs `check.mjs --static-only` (powered by `cheerio`) automatically. For real-browser verification, use the **`chrome-devtools` MCP** tools (`new_page` / `navigate_page` / `evaluate_script` / `list_console_messages` / `take_screenshot`) against `preview.html`:
1. Verify zero runtime/console errors and `window.CW` initialization.
2. Verify all slides stay within the `1920 × 1080` stage bounds without overflow or clipped controls.
3. Verify bilingual toggle (`zh`/`en`) preserves interaction state and updates canvas/status labels.
4. Verify `data-flow-highlight="single-fill"` SVG, `.ix-table-wrap` shell, terminal scroll containment, and 3D scene controls.

## Delivery & Closure

Before `deliver`, remove third-party branding/copyright strings from user-facing copy, keep multi-volume counts/jump offsets/return anchors in sync, refresh `live.json`, `memory.json`, and SHA-256 digests, and record actual token usage from `transcript.jsonl`.

Final delivery outputs under `courseware/<english-slug>/`:
- `content_<english-slug>.md`
- `content_<english-slug>.json`
- `<english-slug>.html`
- `<english-slug>.pptx` (optional via `--formats html,pptx` or `cli.mjs export`; captures entry timing `<p:timing>`, optional MCP step-frame shots from `--shots <dir>`, and interactive HTML hyperlinks)
