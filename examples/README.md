# Examples

Place sanitized, anonymized demonstration inputs and outputs in this directory (for example, sample `content_<slug>.json`, `content_<slug>.md`, or rendered `<slug>.html` files).

## Sanitized Demo: Binary Basics (`examples/demo/`)

- **Offline HTML Preview**: [examples/demo/binary-basics.html](demo/binary-basics.html) — 4-slide bilingual interactive deck (*Binary Basics / 二进制基础*) generated via `scripts/cli.mjs` from `cst/TEMPLATE.html`.
- **Sanitized Input Brief & Content**: [examples/demo/content_binary-basics.json](demo/content_binary-basics.json)
- **Verification Report**: [examples/demo/verify-report.json](demo/verify-report.json)

### How to Preview Offline

1. Open `examples/demo/binary-basics.html` directly in any modern desktop browser (double-click the file or drag it into Chrome/Edge/Safari/Firefox — no local server or internet connection required).
2. Use the top-bar language toggle (or keyboard arrows `←` / `→`) to switch between Chinese and English and navigate slides, then try the interactive quiz on Slide 4.
3. To re-run static verification or batch metrics on the demo:
   ```bash
   node scripts/check-static.mjs examples/demo/binary-basics.html
   node scripts/eval-metrics.mjs examples/demo
   ```

> **Privacy Notice:** Do not store or commit raw lecture materials, un-anonymized student records, survey responses, or local `runs/` state files here.
