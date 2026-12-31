---
name: courseware-workflow
description: Create, revise, verify, review, and deliver bilingual interactive Lab HTML & PPTX courseware across all disciplines with CST single-source-of-truth and closed-loop live.json/memory.json state machine.
metadata:
  version: "3.2.1"
  compatibility: "Antigravity, Codex, Claude, Generic Markdown Agents"
  whenToUse: "当用户要求制作、修改、审查或交付 Lab HTML/PPTX 课件，或要求恢复、检查本课件工作流时使用。"
---

# Courseware Workflow (v3.2.1)

Default to **Main Agent** execution. Spawn at most one isolated subagent only when explicitly requested by the user; never auto-start Generator/Reviewer pairs.

## CST Single Source of Truth (Load On Demand)

Read only what the current step requires:
- Data & slide schema contract: [cst/CONTENT.md](cst/CONTENT.md)
- Visual, interaction, diagram & delivery rules: [cst/SPEC.md](cst/SPEC.md)
- Offline HTML stage skeleton: [cst/TEMPLATE.html](cst/TEMPLATE.html)

## Closed-Loop State Machine

```text
draft ──(build)──▶ built ──(verify via chrome-devtools MCP)──▶ verified
                                                                  │
delivered ◀──(deliver)── approved ◀──(feedback)── awaiting_human ◀──(review)
```

- Any `patch-slide`, `patch-meta`, or `cst/*` hash change automatically invalidates verification/review and resets `phase` to `draft`.
- State sync: `runs/<task-id>/live.json` is the sole truth; every write atomically refreshes `runs/<task-id>/memory.json` (compact summary, no HTML).
- Context recovery: run `resume` first, then use `page` + `patch-slide` for single-slide edits without loading full `live.json`.

### Human Review (`awaiting_human`) Usability

Non-developer reviewers (e.g., instructors or TAs) do **not** need to hand-author `review-patch.json` or JSON payloads. They may provide plain-text or Markdown bullet feedback directly in conversation, for example:

```markdown
- Slide 3: change English term "Bitmask" to "Bit Mask"
- Slide 4: add a hint explaining 2^3 = 8 before showing the answer
```

When receiving plain-text/Markdown feedback during `verified` or `awaiting_human`:
1. The Agent translates each item into a schema-compliant `review-patch.json` (`schemas/review-patch.schema.json`, bound to the current `preview.artifact_sha256`, with `severity`, `area`, optional `slide_id`, `message`, and `suggestion`).
2. Record the structured issues via `node scripts/cli.mjs review --live <live.json> --input <review-patch.json>` (or record the reviewer's decision via `cli.mjs feedback --decision revise --notes "<summary>"` before applying `patch-slide` / `patch-meta` edits).
3. Never ask non-developer reviewers to edit JSON schemas or compute `artifact_sha256` manually.

## CLI Commands

Run from the Skill directory (outputs default to `process.cwd()/courseware/<slug>/` or `--workspace <dir>`):

```text
node scripts/cli.mjs init --live <live.json> --content <source.json> [--source-html <existing.html>] [--task-id <id>]
node scripts/cli.mjs page --live <live.json> (--page <n>|--slide-id <sN>)
node scripts/cli.mjs patch-slide --live <live.json> (--page <n>|--slide-id <sN>) --input <slide.json>
node scripts/cli.mjs patch-meta --live <live.json> --input <meta.json>
node scripts/cli.mjs build --live <live.json>
node scripts/cli.mjs verify --live <live.json> --input <verify-report.json>
node scripts/cli.mjs review --live <live.json> --input <review-patch.json>
node scripts/cli.mjs feedback --live <live.json> --decision <approve|revise|abort> [--notes <text>]
node scripts/cli.mjs deliver --live <live.json> [--workspace <dir>] [--publish <dir>] [--formats html,pptx] [--shots <dir>]
node scripts/cli.mjs export --live <live.json> --format pptx [--shots <dir>] [--output <file.pptx>]
node scripts/cli.mjs import --pptx <file.pptx> --live <live.json> [--task-id <id>]
node scripts/cli.mjs status --live <live.json>
node scripts/cli.mjs usage --live <live.json> (--input-tokens <n>|--prompt-tokens <n>) [--cached-tokens <n>] [--output-tokens <n>|--completion-tokens <n>] [--model <name>] [--provider <name>] [--cost-cny <amount>] [--cost-usd <amount>]
node scripts/cli.mjs opik-export --live <live.json> [--output <opik-trace.json>] [--upload]
node scripts/cli.mjs memory --live <live.json> [--output <memory.json>] [--context-tokens <n>]
node scripts/cli.mjs resume --live <live.json> [--context-tokens <n>]
node scripts/eval-metrics.mjs --dataset tests/datasets/static-benchmark.json [--experiment <name>] [--out <report.json>] [--upload] [--json]
```

## Five Hard Gates

1. **Offline single-file & 12 static redlines**: zero remote CDN/fonts/scripts, zero inline `style=`, LF line endings, no local absolute paths; enforce container-query vector scaling (`container-type: size` + `--u`), inline `<script>` JS syntax check (`vm.Script`), ban legacy bitmap stage `scale()`, `backdrop-filter` on text, `!important` overrides, `@keyframes titleRise`, SVG `<title>`, invalid `stroke-dasharray="true|false"`, deprecated `.zh`/`.en`/`.intro-merged`, and >2 `.hl-mark` per slide.
2. **Mandatory browser verify**: run `chrome-devtools` MCP on `preview.html` (zero console errors, `window.CW` init, `1920×1080` bounds, bilingual toggle, interactive controls) and record via `cli.mjs verify` before `review`.
3. **No silent truncation**: `review` records all issues in `live.review.issues`; `deliver` blocks if any `critical` or `high` issue remains.
4. **Copy-on-write source**: existing HTML passed via `--source-html` is never mutated in place.
5. **Delivery closure**: output `content_<slug>.md`, `content_<slug>.json`, `<slug>.html`, `opik-trace_<slug>.json` (and optional `<slug>.pptx`) under `courseware/<slug>/` after `approve`.
