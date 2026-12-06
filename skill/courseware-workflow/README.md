# Courseware Workflow Skill

`courseware-workflow` is a portable Agent Skill for producing bilingual,
interactive Lab HTML courseware. The Main Agent performs generation, review,
revision, verification, and delivery. A subagent is used only when explicitly
requested and is limited to one isolated task.

## Capabilities

- Generate single-file interactive HTML from structured course content.
- Preserve an existing HTML source and edit only a task working copy.
- Keep one `live.json` build state and one lightweight `memory.json` recovery
  summary per task.
- Present a real preview before requesting feedback.
- Deliver HTML, Markdown, and JSON as one approved package.
- Provide standards for charts, diagrams, neural networks, terminals, and linked
  experiments.

## Bundled Standards

The Skill bundles a single unified specification and HTML template:

```text
references/spec.md      # Unified design, content, diagram, and delivery spec
assets/TEMPLATE.html    # Lab theme HTML skeleton with inline styles & runtime
assets/live.schema.json # Task state JSON Schema (validated with ajv)
```

## Installation & Requirements

Node.js 20 or newer is required (`npm install` installs `ajv` and `cheerio`).
Runtime browser validation uses `chrome-devtools` MCP.

Copy or link this Skill directory into your Agent host's skills folder (e.g., `.agents/skills/courseware-workflow/`).

## Usage

```text
Use $courseware-workflow to create an 18-slide bilingual Lab HTML deck for
"Linux File Systems". The audience is first-year computer science students.
```

The user reviews the generated preview and provides natural-language revision or
approval in the active conversation interface. No manual JSON editing is required.

## Verification

```bash
node scripts/verify-package.mjs
```

The source repository keeps one editable Skill. Packaging creates the plugin's
nested Skill copy and writes archives, checksums, and version metadata to
`dist/v<version>/`.

## Compatibility

- Codex Skill and Codex marketplace plugin.
- DSH native Skill discovery.
- DeepSeek Harness project-level Agent workflow.
- Claude-style project instructions.
- Markdown-based generic Agents.

## License

MIT License, Copyright (c) 2026 Courseware Workflow Contributors.

Third-party teaching material, images, fonts, and runtime libraries remain subject
to their own licenses.
