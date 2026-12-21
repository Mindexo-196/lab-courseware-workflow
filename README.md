# Courseware Workflow Skill (v3.2.0)

`courseware-workflow` is a portable Agent Skill for producing bilingual,
interactive Lab HTML & PPTX courseware across disciplines. The Main Agent
performs generation, verification, review, revision, and delivery. A subagent
is used only when explicitly requested and is limited to one isolated task.

## Capabilities

- **CST Single Source of Truth**: strict separation of data contract
  (`cst/CONTENT.md`), visual/density/interaction rules (`cst/SPEC.md`), and
  offline vector-scaled HTML skeleton (`cst/TEMPLATE.html`).
- **Closed-Loop State Machine**: `runs/<task-id>/live.json` drives
  `draft -> built -> verified -> awaiting_human -> approved -> delivered` and
  atomically syncs compact `runs/<task-id>/memory.json` for context recovery.
- **Swiss Technical Blueprint & Zero-Bitmap Vector Scaling**: archival drafting
  paper (`#ffffff` / `20px` dot grid, Prussian graphite ink, cobalt `#1b5cff`
  orthogonal bus pulse), container-query scaling (`container-type: size` + `--u`),
  built-in `CW.sim` engine, dual-tab quiz & scenario picker, native
  `[data-lang-zh][data-lang-en]` sync, and 12 static redline checks (including
  `vm.Script` inline JS syntax verification).
- **Zero-Dependency Fallback**: works out of the box on Node.js 20+ without
  `node_modules` (built-in schema & DOM audit fallbacks), and upgrades
  automatically when `ajv`, `cheerio`, `pptxgenjs`, etc. are installed.
- **Copy-on-Write & Delivery Closure**: preserves `--source-html` untouched and
  delivers `<slug>.html`, `content_<slug>.json`, `content_<slug>.md` (and
  optional `<slug>.pptx`).

## Package Structure

```text
SKILL.md                     # Agent entry point & five hard gates
cst/CONTENT.md               # Slide data schema & bilingual manifest contract
cst/SPEC.md                  # Visual, density, diagram & delivery specification
cst/TEMPLATE.html            # Offline Lab HTML skeleton & built-in layouts
schemas/*.schema.json        # live, memory, verify-report & review-patch schemas
scripts/cli.mjs              # Unified closed-loop state machine CLI
scripts/check-static.mjs     # 10-gate offline HTML static auditor
scripts/pptx.mjs             # PPTX export/import adapter
scripts/verify-package.mjs   # Package checksum & version consistency verifier
```

## Installation & Requirements

- Node.js `>=20` (no mandatory `npm install` required for HTML workflow; install
  dependencies from `package.json` to enable `ajv`, `cheerio`, and PPTX export).
- `chrome-devtools` MCP for mandatory runtime browser verification.

Copy this Skill directory into your Agent host's skills folder (e.g.,
`~/.gemini/config/skills/courseware-workflow/` or `.agents/skills/courseware-workflow/`).

## Verification

```bash
node scripts/verify-package.mjs
```

## Compatibility

- Antigravity, Codex, Claude, and Markdown-based generic Agents.

## License

MIT License, Copyright (c) 2026 Courseware Workflow Contributors.

Third-party teaching material, images, fonts, and runtime libraries remain subject
to their own licenses.
