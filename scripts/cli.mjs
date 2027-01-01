// courseware-workflow v3.2.1 统一闭环状态机与 JSON 同步 CLI
import process from "node:process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkHtmlFile } from "./check-static.mjs";
import {
  buildOpikTracePayload,
  ensureOpikTrace,
  normalizeUsage,
  recordFeedbackScore,
  recordSpan,
  syncToOpik
} from "./opik-adapter.mjs";

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(SCRIPTS_DIR, "..");
const CST_CONTENT_PATH = join(SKILL_ROOT, "cst/CONTENT.md");
const CST_SPEC_PATH = join(SKILL_ROOT, "cst/SPEC.md");
const CST_TEMPLATE_PATH = join(SKILL_ROOT, "cst/TEMPLATE.html");
const LIVE_SCHEMA_PATH = join(SKILL_ROOT, "schemas/live.schema.json");
const VERIFY_SCHEMA_PATH = join(SKILL_ROOT, "schemas/verify-report.schema.json");
const REVIEW_SCHEMA_PATH = join(SKILL_ROOT, "schemas/review-patch.schema.json");

const VERSION = "3.2.1";
const DEFAULT_CONTEXT_WINDOW_TOKENS = 1_048_576;
const CONTEXT_EFFECTIVE_PERCENT = 95;
const BYTES_PER_TOKEN_ESTIMATE = 4;
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };
const SCREENS = new Set([
  "screen-cover", "screen-text", "screen-split", "screen-table",
  "screen-figure", "screen-widget", "screen-summary", "screen-quiz"
]);
const METADATA_KEYS = [
  "course", "course_en", "chapter", "chapter_en", "part", "part_en",
  "range", "range_en", "deck_title", "deck_title_en", "deck_sub", "deck_sub_en",
  "date", "members", "members_en", "deck_version"
];

let ajvInstance = null;
const validators = new Map();

async function getValidator(schemaPath) {
  if (validators.has(schemaPath)) return validators.get(schemaPath);
  try {
    if (!ajvInstance) {
      const { default: Ajv2020 } = await import("ajv/dist/2020.js");
      ajvInstance = new Ajv2020({ allErrors: true, strict: false });
    }
    const schema = JSON.parse(await readFile(schemaPath, "utf8"));
    const fn = ajvInstance.compile(schema);
    validators.set(schemaPath, fn);
    return fn;
  } catch {
    validators.set(schemaPath, null);
    return null;
  }
}

function usage() {
  console.error(`courseware-workflow v${VERSION} CLI
Usage:
  node scripts/cli.mjs init --live <live.json> --content <source.json> [--source-html <existing.html>] [--task-id <id>]
  node scripts/cli.mjs page --live <live.json> (--page <n>|--slide-id <sN>)
  node scripts/cli.mjs patch-slide --live <live.json> (--page <n>|--slide-id <sN>) --input <slide.json>
  node scripts/cli.mjs patch-meta --live <live.json> --input <meta.json>
  node scripts/cli.mjs build --live <live.json>
  node scripts/cli.mjs verify --live <live.json> --input <verify-report.json>
  node scripts/cli.mjs review --live <live.json> --input <review-patch.json>
  node scripts/cli.mjs feedback --live <live.json> --decision approve|revise|abort [--notes <text>]
  node scripts/cli.mjs deliver --live <live.json> [--workspace <dir>] [--publish <dir>] [--formats html,pptx] [--shots <dir>]
  node scripts/cli.mjs export --live <live.json> --format pptx [--shots <dir>] [--output <file.pptx>]
  node scripts/cli.mjs import --pptx <file.pptx> --live <live.json> [--task-id <id>]
  node scripts/cli.mjs status --live <live.json>
  node scripts/cli.mjs usage --live <live.json> (--input-tokens <n>|--prompt-tokens <n>) [--cached-tokens <n>] [--output-tokens <n>|--completion-tokens <n>] [--model <name>] [--provider <name>] [--cost-cny <amount>] [--cost-usd <amount>]
  node scripts/cli.mjs opik-export --live <live.json> [--output <opik-trace.json>] [--upload]
  node scripts/cli.mjs memory --live <live.json> [--output <memory.json>] [--context-tokens <n>]
  node scripts/cli.mjs resume --live <live.json> [--context-tokens <n>]`);
}

function parseArgs(argv) {
  const args = { action: argv[0] };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--upload") args.upload = true;
    else if (arg === "--force") {
      throw new Error("--force is not supported: state transitions must satisfy workflow gates.");
    } else if (arg === "--report") {
      throw new Error("Unknown flag --report. Did you mean --input <verify-report.json>?");
    } else if (arg.startsWith("--")) {
      const val = argv[++i];
      if (val === undefined) throw new Error(`${arg} requires a value.`);
      args[arg.slice(2)] = val;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

const now = () => new Date().toISOString();
const sha256 = content => createHash("sha256").update(content).digest("hex");
const shownPath = p => relative(process.cwd(), p).replaceAll("\\", "/") || ".";
const safeName = val => String(val).replace(/[\\/:*?"<>|]/g, "_").trim() || "courseware";

function deliverySlug(live) {
  const m = live.deck.metadata;
  return safeName(m.delivery_slug || m.deck_title_en || m.deck_title)
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "courseware";
}

async function readJson(p) {
  return JSON.parse((await readFile(p, "utf8")).replace(/^\uFEFF/, ""));
}

async function writeJson(p, value) {
  await mkdir(dirname(p), { recursive: true });
  const text = `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(p, text, "utf8");
  return text;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function valueAt(root, path) {
  return path.split(".").reduce((v, k) => (v == null ? undefined : v[k]), root);
}

const hasValue = v => v !== undefined && v !== null && v !== "";

async function cstHashes() {
  const [content, spec, template] = await Promise.all([
    readFile(CST_CONTENT_PATH),
    readFile(CST_SPEC_PATH),
    readFile(CST_TEMPLATE_PATH)
  ]);
  return { content: sha256(content), spec: sha256(spec), template: sha256(template) };
}

function cstBlock(hashes) {
  return {
    content_ref: "cst/CONTENT.md",
    spec_ref: "cst/SPEC.md",
    template_ref: "cst/TEMPLATE.html",
    hashes
  };
}

function history(live, event, note) {
  live.history = live.history || [];
  live.history.push(note ? { at: now(), event, note } : { at: now(), event });
}

function resetVerificationState(live, reason) {
  live.phase = "draft";
  live.preview.checks.browser = {};
  live.review = { status: "pending", issues: [], summary: "", artifact_sha256: "", reviewed_at: null };
  live.human = { decision: "pending", notes: "", updated_at: null };
  history(live, "invalidate", reason);
}

function contextBudget(contextTokens = DEFAULT_CONTEXT_WINDOW_TOKENS) {
  const effectiveTokens = Math.floor(contextTokens * (CONTEXT_EFFECTIVE_PERCENT / 100));
  const recommendedTokens = Math.floor(effectiveTokens * 0.5);
  const hardLimitTokens = Math.floor(contextTokens * 1.25);
  return {
    context_tokens: contextTokens,
    recommended_bytes: recommendedTokens * BYTES_PER_TOKEN_ESTIMATE,
    hard_limit_bytes: hardLimitTokens * BYTES_PER_TOKEN_ESTIMATE
  };
}

function buildMemoryObject(livePath, live, sourceBytes) {
  const openIssues = (live.review?.issues || []).slice(0, 12);
  return {
    schema: "courseware/memory/v3",
    version: VERSION,
    task_id: live.task_id,
    phase: live.phase,
    updated_at: now(),
    task: {
      objective: live.brief?.objective || "",
      audience: live.brief?.audience || "",
      scope: live.brief?.scope || "",
      delivery: live.brief?.delivery || "",
      ...(live.brief?.request ? { request: live.brief.request } : {})
    },
    content: {
      ref: shownPath(livePath),
      sha256: sha256(sourceBytes),
      cst: live.cst.hashes
    },
    pages: (live.deck?.slides || []).map((s, idx) => ({
      page: idx + 1,
      id: s.id || `s${idx + 1}`,
      type: s.type || "screen-text",
      title: s.title || live.deck.metadata?.deck_title || "",
      title_en: s.title_en || live.deck.metadata?.deck_title_en || "",
      interactive: Boolean(s.widget || /data-iw=/.test(`${s.body_html || ""}${s.left_html || ""}${s.right_html || ""}`))
    })),
    history: {
      summary: live.review?.summary || "",
      total_issues: (live.review?.issues || []).length,
      open_issues: openIssues,
      human_decision: live.human?.decision || "pending",
      recent_events: (live.history || []).slice(-10)
    },
    usage: live.usage || null
  };
}

async function writeMemoryFile(livePath, live, sourceBytes, contextTokens = DEFAULT_CONTEXT_WINDOW_TOKENS) {
  const memoryPath = join(dirname(livePath), "memory.json");
  const memoryObj = buildMemoryObject(livePath, live, sourceBytes);
  const text = await writeJson(memoryPath, memoryObj);
  return {
    output: memoryPath,
    bytes: Buffer.byteLength(text, "utf8"),
    budget: contextBudget(contextTokens)
  };
}

async function persistLive(livePath, live) {
  const text = await writeJson(livePath, live);
  await writeMemoryFile(livePath, live, Buffer.from(text, "utf8"));
}

async function assertSchema(schemaPath, data, label) {
  const validate = await getValidator(schemaPath);
  if (validate && !validate(data)) {
    const msgs = (validate.errors || []).map(e => `${e.instancePath || "/"} ${e.message}`);
    throw new Error(`Invalid ${label}:\n- ${msgs.join("\n- ")}`);
  }
}

function validateDeckSemantic(live) {
  const errors = [];
  const deck = live.deck;
  if (!deck || deck.theme !== "lab") errors.push("deck.theme must be 'lab'");
  const meta = deck?.metadata || {};
  for (const key of METADATA_KEYS) {
    if (!hasValue(meta[key])) errors.push(`deck.metadata.${key} is required`);
  }
  const overrides = deck?.style_overrides || [];
  const forbiddenGlobalRule = /^\s*(?::root|html|body|#stage|\.stage|\.topbar|\.bottombar|\.slide)\s*(?:\{|,)/i;
  for (const css of overrides) {
    if (/<\/style>/i.test(css)) errors.push("deck.style_overrides must not contain </style>");
    if (/!important/i.test(css)) errors.push("deck.style_overrides must not use !important");
    if (/backdrop-filter\s*:\s*(?!none\b)/i.test(css)) errors.push("deck.style_overrides must not use backdrop-filter on text panels");
    if (forbiddenGlobalRule.test(css)) errors.push(`deck.style_overrides must be slide-scoped, cannot override global selector: ${css.slice(0, 48)}`);
  }
  const slides = deck?.slides || [];
  if (slides.length < 2) errors.push("deck.slides must have at least 2 slides");
  const seenIds = new Set();
  slides.forEach((s, idx) => {
    const label = s.id || `slide ${idx + 1}`;
    if (!s.id) errors.push(`slide ${idx + 1} missing id`);
    else if (seenIds.has(s.id)) errors.push(`duplicate slide id: ${s.id}`);
    else seenIds.add(s.id);
    if (!SCREENS.has(s.type)) errors.push(`${label} invalid type: ${s.type}`);

    // 按屏型强制校验必填槽位与联动声明
    if (s.type === "screen-cover" && !hasValue(s.visual_html)) {
      errors.push(`${label} (screen-cover) requires visual_html`);
    }
    if (s.type === "screen-split" && (!hasValue(s.left_html) || !hasValue(s.right_html))) {
      errors.push(`${label} (screen-split) requires both left_html and right_html`);
    }
    if (s.type === "screen-table" && !/<table\b/i.test(s.body_html || "")) {
      errors.push(`${label} (screen-table) body_html must include a semantic <table>`);
    }
    if ((s.type === "screen-text" || s.type === "screen-figure" || s.type === "screen-summary") && !hasValue(s.body_html)) {
      errors.push(`${label} (${s.type}) requires body_html`);
    }
    if (s.type === "screen-widget" || s.type === "screen-quiz") {
      if (!hasValue(s.body_html)) errors.push(`${label} (${s.type}) requires body_html`);
      if (!s.widget || !hasValue(s.widget.key) || !hasValue(s.widget.instance_key)) {
        errors.push(`${label} (${s.type}) requires widget.key and widget.instance_key`);
      }
      if (!hasValue(s.linked_state)) errors.push(`${label} (${s.type}) requires linked_state`);
      if (!Array.isArray(s.linked_components) || s.linked_components.length < 2) {
        errors.push(`${label} (${s.type}) requires at least 2 linked_components`);
      }
    }
  });
  return errors;
}

async function assertLiveValid(live) {
  await assertSchema(LIVE_SCHEMA_PATH, live, "live.json");
  const semErrors = validateDeckSemantic(live);
  if (semErrors.length) throw new Error(`Invalid live.json:\n- ${semErrors.join("\n- ")}`);
}

// --- HTML 模板渲染引擎（保留原 TEMPLATE.html 语法完全兼容） ---
function replaceConditionals(source, vars) {
  const pattern = /<!--@if:([\w.]+)-->([\s\S]*?)<!--\/@if:\1-->/;
  let result = source;
  let match;
  while ((match = result.match(pattern))) {
    const rep = hasValue(valueAt(vars, match[1])) ? match[2] : "";
    result = result.slice(0, match.index) + rep + result.slice(match.index + match[0].length);
  }
  return result;
}

function renderFragment(fragment, vars, rawSlots) {
  const sentinels = new Map();
  let output = replaceConditionals(fragment, vars);
  output = output.replace(/<!--@(?:body(?::(left|right|visual))?|slot:deck)-->/g, (_, part) => {
    const key = part ? `body:${part}` : "body";
    const sentinel = `@@CW_RAW_${sentinels.size}@@`;
    sentinels.set(sentinel, rawSlots[key] || "");
    return sentinel;
  });
  output = output.replace(/\{\{([^{}]+)\}\}/g, (_, path) => {
    const val = valueAt(vars, path.trim());
    if (!hasValue(val)) throw new Error(`Missing template value: ${path.trim()}`);
    return escapeHtml(val);
  });
  for (const [sentinel, raw] of sentinels) {
    output = output.replaceAll(sentinel, () => raw);
  }
  return output;
}

function parseDeckBlocks(templateSource) {
  const match = templateSource.match(/<template id="deck-blocks">([\s\S]*?)<\/template>/);
  if (!match) throw new Error('Template is missing <template id="deck-blocks">.');
  const blocks = new Map();
  const blockPattern = /<!--@block:(screen-[\w-]+)-->([\s\S]*?)<!--\/@block:\1-->/g;
  for (const item of match[1].matchAll(blockPattern)) {
    blocks.set(item[1], item[2].trim());
  }
  return blocks;
}

function replaceKnownVariables(source, vars) {
  return source.replace(/\{\{([^{}]+)\}\}/g, (orig, rawPath) => {
    const val = valueAt(vars, rawPath.trim());
    return hasValue(val) ? escapeHtml(val) : orig;
  });
}

async function buildDeckHtml(live, outputPath) {
  const templateSource = (await readFile(CST_TEMPLATE_PATH, "utf8")).replaceAll("\r\n", "\n");
  const blocks = parseDeckBlocks(templateSource);
  const deck = live.deck;
  const meta = deck.metadata;
  const total = deck.slides.length;
  const globals = {
    lang: meta.lang || "zh",
    theme: deck.theme || "lab",
    version: meta.deck_version,
    slides: total,
    deck_title: meta.deck_title,
    deck_en: meta.deck_title_en,
    deck_title_en: meta.deck_title_en,
    deck_sub: meta.deck_sub,
    deck_sub_en: meta.deck_sub_en,
    course: meta.course,
    course_en: meta.course_en,
    chapter: meta.chapter,
    chapter_en: meta.chapter_en,
    part: meta.part,
    part_en: meta.part_en,
    range: meta.range,
    range_en: meta.range_en,
    date: meta.date,
    members: meta.members,
    members_en: meta.members_en,
    deck_version: meta.deck_version,
    total,
    total_padded: String(total).padStart(2, "0"),
    workflow_version: VERSION
  };

  const renderedSlides = deck.slides.map((slide, index) => {
    const fragment = blocks.get(slide.type);
    if (!fragment) throw new Error(`Unknown slide block in TEMPLATE.html: ${slide.type}`);
    const page = index + 1;
    const foot = slide.foot || `${meta.deck_title} · ${String(page).padStart(2, "0")}/${String(total).padStart(2, "0")}`;
    const s = {
      ...slide,
      foot,
      iw: slide.widget?.key || "",
      iw_key: slide.widget?.instance_key || "",
      iw_title: slide.widget?.title || "",
      iw_title_en: slide.widget?.title_en || "",
      iw_value: slide.widget?.value ?? ""
    };
    const vars = {
      ...globals,
      ...slide,
      s,
      page,
      page_padded: String(page).padStart(2, "0"),
      slide_class: slide.type === "screen-cover" ? "slide cover on" : "slide",
      title_class: slide.title_compact ? "h2 compact" : "h2"
    };
    const rendered = renderFragment(fragment, vars, {
      body: slide.body_html || "",
      "body:left": slide.left_html || "",
      "body:right": slide.right_html || "",
      "body:visual": slide.visual_html || ""
    });
    if (!slide.linked_components?.length) return rendered;
    const linkedTypes = [...new Set(slide.linked_components.map(c => c.type))];
    const attrs =
      ` data-linked-count="${slide.linked_components.length}"` +
      ` data-linked-types="${escapeHtml(linkedTypes.join(" "))}"` +
      ` data-linked-state="${escapeHtml(slide.linked_state || "")}"`;
    return rendered.replace("<section ", () => `<section${attrs} `);
  });

  let html = replaceKnownVariables(templateSource, globals);
  html = html.replace(
    /<meta charset="utf-8">/i,
    () => `<meta charset="utf-8">\n<meta name="courseware-workflow" content="${VERSION}">`
  );
  if (Array.isArray(deck.style_overrides) && deck.style_overrides.length > 0) {
    const overrides = deck.style_overrides.join("\n").trim();
    html = html.replace("</head>", () => `<style data-content-overrides="${VERSION}">\n${overrides}\n</style>\n</head>`);
  }
  html = html.replace("<!--@slot:deck-->", () => renderedSlides.join("\n"));
  html = html.replace(
    /\s*<!-- 屏型片段：不渲染；装配时取用，最后整块删除 -->\s*<template id="deck-blocks">[\s\S]*?<\/template>/,
    ""
  );
  html = html.replace(/<template id="deck-blocks">[\s\S]*?<\/template>/, "");

  if (!/data-iw=["']three["']/.test(html)) {
    html = html
      .replace(/\s*<script type="text\/javascript" data-runtime="three"[^>]*><\/script>/, "")
      .replace(/\s*<script data-runtime="three"[^>]*><\/script>/, "");
  }

  html = html.replaceAll("\r\n", "\n");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, "utf8");
}

// --- 状态机动作实现 ---
async function initLive(args) {
  if (!args.live || !args.content) throw new Error("init requires --live and --content.");
  const source = await readJson(resolve(args.content));
  const legacy = source.schema === "workflow/task-content/v1";
  const taskId = args["task-id"] || source.task_id;
  if (!taskId) throw new Error("Task id is required.");
  const live = {
    schema: "workflow/live/v3",
    version: VERSION,
    task_id: taskId,
    phase: "draft",
    brief: source.brief,
    cst: cstBlock(await cstHashes()),
    deck: legacy ? {
      theme: source.theme || "lab",
      metadata: source.metadata,
      content: source.content || {},
      interaction: source.interaction_review || null,
      style_overrides: source.style_overrides || [],
      slides: source.slides
    } : source.deck,
    preview: {
      html_ref: "", html_sha256: "", artifact_sha256: "",
      checks: { static: {}, browser: {} }, checked_at: null
    },
    review: { status: "pending", issues: [], summary: "", artifact_sha256: "", reviewed_at: null },
    human: { decision: "pending", notes: "", updated_at: null },
    history: []
  };
  const livePath = resolve(args.live);
  if (args["source-html"]) {
    const original = resolve(args["source-html"]);
    if (!existsSync(original)) throw new Error(`Source HTML not found: ${original}`);
    const working = join(dirname(livePath), "working", basename(original));
    await mkdir(dirname(working), { recursive: true });
    await copyFile(original, working);
    live.source = {
      mode: "copy-on-write",
      original_ref: shownPath(original),
      working_ref: shownPath(working),
      sha256: sha256(await readFile(original))
    };
  }
  history(live, "init", legacy ? "legacy content imported" : "initialized");
  ensureOpikTrace(live);
  recordSpan(live, {
    name: "init",
    type: "general",
    input: { content_ref: shownPath(resolve(args.content)), legacy, has_source_html: Boolean(args["source-html"]) },
    output: { phase: live.phase, slides: live.deck.slides.length }
  });
  await assertLiveValid(live);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, live: shownPath(livePath), phase: live.phase, trace_id: live.opik.trace_id, cst: live.cst }, null, 2));
}

async function pageLive(args) {
  if (!args.live || (!args.page && !args["slide-id"])) throw new Error("page requires --live and (--page or --slide-id).");
  const live = await readJson(resolve(args.live));
  const slides = live.deck?.slides || [];
  const index = args["slide-id"] ? slides.findIndex(s => s.id === args["slide-id"]) : Number(args.page) - 1;
  if (!slides[index]) throw new Error("Requested page was not found.");
  console.log(JSON.stringify({ schema: "courseware/page-context/v3", task_id: live.task_id, page: index + 1, slide: slides[index] }, null, 2));
}

async function patchSlideLive(args) {
  if (!args.live || !args.input || (!args.page && !args["slide-id"])) {
    throw new Error("patch-slide requires --live, --input, and (--page or --slide-id).");
  }
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  const patch = await readJson(resolve(args.input));
  const slides = live.deck?.slides || [];
  const index = args["slide-id"] ? slides.findIndex(s => s.id === args["slide-id"]) : Number(args.page) - 1;
  if (!slides[index]) throw new Error("Target slide not found.");
  slides[index] = { ...slides[index], ...patch };
  resetVerificationState(live, `patch-slide ${slides[index].id}`);
  recordSpan(live, {
    name: "patch-slide",
    type: "tool",
    input: { page: index + 1, slide_id: slides[index].id, patched_keys: Object.keys(patch) },
    output: { phase: live.phase }
  });
  await assertLiveValid(live);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, phase: live.phase, page: index + 1, slide_id: slides[index].id }, null, 2));
}

async function patchMetaLive(args) {
  if (!args.live || !args.input) throw new Error("patch-meta requires --live and --input.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  const patch = await readJson(resolve(args.input));
  if (patch.metadata) live.deck.metadata = { ...live.deck.metadata, ...patch.metadata };
  if (patch.style_overrides) live.deck.style_overrides = patch.style_overrides;
  if (patch.content) live.deck.content = { ...live.deck.content, ...patch.content };
  resetVerificationState(live, "patch-meta");
  recordSpan(live, {
    name: "patch-meta",
    type: "tool",
    input: { patched_sections: Object.keys(patch) },
    output: { phase: live.phase }
  });
  await assertLiveValid(live);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, phase: live.phase }, null, 2));
}

async function buildLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertLiveValid(live);
  const buildStartedAt = now();
  live.cst = cstBlock(await cstHashes());
  live.phase = "building";
  history(live, "build:start");
  await persistLive(livePath, live);

  const previewPath = join(dirname(livePath), "preview.html");
  await buildDeckHtml(live, previewPath);
  if (live.source?.working_ref) {
    await copyFile(previewPath, resolve(live.source.working_ref));
  }

  const staticStartedAt = now();
  const staticReport = await checkHtmlFile(previewPath);
  const staticEndedAt = now();
  const previewBytes = await readFile(previewPath);
  const artifactSha256 = sha256(Buffer.concat([
    Buffer.from(JSON.stringify(live.deck)),
    await readFile(CST_CONTENT_PATH),
    await readFile(CST_SPEC_PATH),
    await readFile(CST_TEMPLATE_PATH),
    previewBytes,
    Buffer.from(JSON.stringify(staticReport))
  ]));

  live.preview = {
    html_ref: shownPath(previewPath),
    html_sha256: sha256(previewBytes),
    artifact_sha256: artifactSha256,
    checks: {
      static: staticReport,
      browser: { passed: false, pending: true, reason: "Awaiting chrome-devtools MCP verification via cli.mjs verify." }
    },
    checked_at: now()
  };
  live.review = { status: "pending", issues: [], summary: "", artifact_sha256: "", reviewed_at: null };
  live.human = { decision: "pending", notes: "", updated_at: null };
  live.phase = staticReport.passed ? "built" : "blocked";
  history(live, "build:done", staticReport.passed ? "static passed -> built" : "static failed -> blocked");
  const buildSpan = recordSpan(live, {
    name: "build",
    type: "general",
    startTime: buildStartedAt,
    endTime: now(),
    input: { slides: live.deck.slides.length, cst_hashes: live.cst.hashes },
    output: { phase: live.phase, preview_ref: live.preview.html_ref, artifact_sha256: artifactSha256 }
  });
  const staticSpan = recordSpan(live, {
    name: "static-guardrail",
    type: "guardrail",
    parentSpanId: buildSpan.id,
    startTime: staticStartedAt,
    endTime: staticEndedAt,
    input: { preview_ref: live.preview.html_ref },
    output: { passed: staticReport.passed, error_count: (staticReport.errors || []).length, warnings: (staticReport.warnings || []).length }
  });
  recordFeedbackScore(live, {
    name: "static_gate_pass",
    value: staticReport.passed ? 1 : 0,
    reason: staticReport.passed ? "All 12 static redline gates passed" : (staticReport.errors || []).slice(0, 3).join("; "),
    categoryName: "static_guardrail",
    spanId: staticSpan.id
  });
  await persistLive(livePath, live);

  console.log(JSON.stringify({
    passed: staticReport.passed,
    phase: live.phase,
    preview: live.preview.html_ref,
    artifact_sha256: artifactSha256,
    static: staticReport,
    next_action: staticReport.passed ? "verify" : "fix-static"
  }, null, 2));
  if (!staticReport.passed) process.exitCode = 1;
}

async function verifyLive(args) {
  if (!args.live || !args.input) throw new Error("verify requires --live and --input.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertLiveValid(live);
  if (live.phase !== "built" && live.phase !== "verified") {
    throw new Error(`verify requires phase 'built', current phase is '${live.phase}'.`);
  }
  const report = await readJson(resolve(args.input));
  await assertSchema(VERIFY_SCHEMA_PATH, report, "verify-report.json");
  if (report.artifact_sha256 !== live.preview.artifact_sha256) {
    throw new Error("verify report artifact_sha256 does not match current preview.");
  }
  const allChecksPass = report.passed === true &&
    report.console_errors === 0 &&
    Object.values(report.checks || {}).every(v => v === true);

  live.preview.checks.browser = { ...report, verified_at: now(), passed: allChecksPass };
  live.phase = allChecksPass ? "verified" : "blocked";
  history(live, "verify", allChecksPass ? "browser verified" : "browser check failed");
  const verifySpan = recordSpan(live, {
    name: "browser-verify",
    type: "tool",
    input: { artifact_sha256: report.artifact_sha256 },
    output: { passed: allChecksPass, console_errors: report.console_errors, checks: report.checks }
  });
  recordFeedbackScore(live, {
    name: "browser_verify_pass",
    value: allChecksPass ? 1 : 0,
    reason: allChecksPass ? "All chrome-devtools MCP checks passed with 0 console errors" : (report.notes || "Browser verification failed"),
    categoryName: "runtime_verification",
    spanId: verifySpan.id
  });
  const canonicalVerifyPath = join(dirname(livePath), "verify-report.json");
  if (resolve(args.input) !== canonicalVerifyPath) {
    await writeFile(canonicalVerifyPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: allChecksPass, phase: live.phase, browser: live.preview.checks.browser }, null, 2));
  if (!allChecksPass) process.exitCode = 1;
}

async function reviewLive(args) {
  if (!args.live || !args.input) throw new Error("review requires --live and --input.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertLiveValid(live);
  if (live.phase !== "verified" && live.phase !== "awaiting_human") {
    throw new Error(`review requires phase 'verified' (run cli.mjs verify first); current phase is '${live.phase}'.`);
  }
  const patch = await readJson(resolve(args.input));
  await assertSchema(REVIEW_SCHEMA_PATH, patch, "review-patch.json");
  if (patch.artifact_sha256 !== live.preview.artifact_sha256) {
    throw new Error("Review patch artifact_sha256 does not match current preview.");
  }
  const issues = (patch.issues || [])
    .map((issue, idx) => ({
      id: issue.id || `R-${idx + 1}`,
      severity: issue.severity || "medium",
      area: issue.area || "visual",
      ...(issue.slide_id ? { slide_id: issue.slide_id } : {}),
      message: issue.message,
      suggestion: issue.suggestion || "按问题描述修改"
    }))
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));

  live.review = {
    status: issues.length ? "needs_revision" : "pass",
    issues,
    summary: patch.summary || "",
    artifact_sha256: patch.artifact_sha256,
    reviewed_at: now()
  };
  live.phase = "awaiting_human";
  history(live, "review", `${issues.length} issues`);
  const blockingCount = issues.filter(i => i.severity === "critical" || i.severity === "high").length;
  const reviewSpan = recordSpan(live, {
    name: "review",
    type: "general",
    input: { artifact_sha256: patch.artifact_sha256 },
    output: { status: live.review.status, total_issues: issues.length, blocking_issues: blockingCount }
  });
  recordFeedbackScore(live, {
    name: "review_blocking_free",
    value: blockingCount === 0 ? 1 : 0,
    reason: blockingCount === 0 ? `No critical/high issues (${issues.length} total)` : `${blockingCount} critical/high issues found`,
    categoryName: "review",
    spanId: reviewSpan.id
  });
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, phase: live.phase, total_issues: issues.length, issues }, null, 2));
}

async function feedbackLive(args) {
  if (!args.live || !args.decision) throw new Error("feedback requires --live and --decision.");
  if (!["approve", "revise", "abort"].includes(args.decision)) {
    throw new Error("decision must be approve, revise, or abort.");
  }
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertLiveValid(live);
  if (args.decision === "approve" && live.phase !== "awaiting_human") {
    throw new Error(`approve requires phase 'awaiting_human', current phase is '${live.phase}'.`);
  }
  live.human = { decision: args.decision, notes: args.notes || "", updated_at: now() };
  live.phase = args.decision === "approve" ? "approved" : args.decision === "revise" ? "draft" : "blocked";
  history(live, "feedback", `${args.decision}${args.notes ? `: ${args.notes}` : ""}`);
  const feedbackSpan = recordSpan(live, {
    name: "human-feedback",
    type: "general",
    input: { decision: args.decision, notes: args.notes || "" },
    output: { phase: live.phase }
  });
  recordFeedbackScore(live, {
    name: "human_approval",
    value: args.decision === "approve" ? 1 : args.decision === "revise" ? 0.5 : 0,
    reason: args.notes || `Human decision: ${args.decision}`,
    categoryName: "human_review",
    source: "ui",
    spanId: feedbackSpan.id
  });
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, phase: live.phase, live: shownPath(livePath) }, null, 2));
}

async function deliverLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertLiveValid(live);
  if (live.human.decision !== "approve" || live.phase !== "approved") {
    throw new Error("deliver requires an approved live.json.");
  }
  if (live.preview?.checks?.browser?.passed !== true) {
    throw new Error("deliver blocked: browser verification has not passed.");
  }
  const blockingIssues = (live.review?.issues || []).filter(i => i.severity === "critical" || i.severity === "high");
  if (blockingIssues.length > 0) {
    throw new Error(`deliver blocked: ${blockingIssues.length} unresolved critical/high review issues.`);
  }

  const workspaceRoot = resolve(args.workspace || process.cwd());
  const slug = deliverySlug(live);
  const publishDir = resolve(args.publish || join(workspaceRoot, "courseware", slug));
  const previewPath = resolve(live.preview.html_ref);
  const targetHtml = join(publishDir, `${slug}.html`);
  const tempHtml = join(publishDir, `.${live.task_id}.promote.html`);

  let html = (await readFile(previewPath, "utf8")).replaceAll("\r\n", "\n");
  await mkdir(publishDir, { recursive: true });
  await writeFile(tempHtml, html, "utf8");
  const report = await checkHtmlFile(tempHtml);
  if (!report.passed) {
    await rm(tempHtml, { force: true });
    throw new Error(`Promoted HTML failed static validation:\n- ${report.errors.join("\n- ")}`);
  }
  await copyFile(tempHtml, targetHtml);
  await rm(tempHtml, { force: true });

  const markdownPath = join(publishDir, `content_${slug}.md`);
  const jsonPath = join(publishDir, `content_${slug}.json`);
  const opikTracePath = join(publishDir, `opik-trace_${slug}.json`);
  const formats = String(args.formats || "html").split(",").map(s => s.trim().toLowerCase());
  let pptxResult = null;
  if (formats.includes("pptx")) {
    const { exportPptx } = await import("./pptx.mjs");
    const pptxOut = join(publishDir, `${slug}.pptx`);
    pptxResult = await exportPptx(live, {
      outputPath: pptxOut,
      htmlFileName: `${slug}.html`,
      shotsDir: args.shots ? resolve(args.shots) : ""
    });
  }

  live.phase = "delivered";
  live.delivery = {
    html_ref: shownPath(targetHtml),
    json_ref: shownPath(jsonPath),
    markdown_ref: shownPath(markdownPath),
    ...(pptxResult ? { pptx_ref: shownPath(pptxResult.outputPath) } : {}),
    opik_trace_ref: shownPath(opikTracePath),
    delivered_at: now()
  };
  history(live, "deliver");
  const deliverSpan = recordSpan(live, {
    name: "deliver",
    type: "tool",
    input: { formats, publish_dir: shownPath(publishDir) },
    output: live.delivery
  });
  recordFeedbackScore(live, {
    name: "delivery_complete",
    value: 1,
    reason: `Delivered to ${shownPath(publishDir)}`,
    categoryName: "delivery",
    spanId: deliverSpan.id
  });
  await assertLiveValid(live);
  await persistLive(livePath, live);
  await writeJson(opikTracePath, buildOpikTracePayload(live));

  const meta = live.deck.metadata;
  const htmlSha = sha256(await readFile(targetHtml));
  const md = `# ${meta.deck_title} — 课件内容与交付说明\n\n` +
    `| 项目 | 内容 |\n| --- | --- |\n| Workflow | ${VERSION} |\n| 课件版本 | ${meta.deck_version} |\n` +
    (meta.discipline ? `| 学科 | ${meta.discipline} |\n` : "") +
    `| 课程 | ${meta.course} |\n| 章节 | ${meta.chapter} |\n| 页数 | ${live.deck.slides.length} |\n` +
    `| 浏览器验收 | ${live.preview.checks.browser.passed ? "pass" : "fail"} |\n` +
    `| 审查状态 | ${live.review.status} |\n| 人工决定 | ${live.human.decision} |\n\n` +
    `## 页面结构\n\n| 页码 | 屏 ID | 屏型 | 标题 |\n| ---: | --- | --- | --- |\n` +
    live.deck.slides.map((s, i) => `| ${i + 1} | ${s.id} | ${s.type} | ${s.title || meta.deck_title} |`).join("\n") +
    `\n\n## 交付校验\n\n- HTML SHA-256: \`${htmlSha}\`\n- CST Content: \`${live.cst.hashes.content}\`\n- CST Spec: \`${live.cst.hashes.spec}\`\n- CST Template: \`${live.cst.hashes.template}\`\n`;
  await writeFile(markdownPath, md, "utf8");
  await writeFile(jsonPath, `${JSON.stringify(live, null, 2)}\n`, "utf8");

  console.log(JSON.stringify({ passed: true, phase: live.phase, delivered: live.delivery }, null, 2));
}

async function exportLive(args) {
  if (!args.live) throw new Error("export requires --live.");
  const format = (args.format || "pptx").toLowerCase();
  if (format !== "pptx") throw new Error(`Unsupported export format: ${format}`);
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertLiveValid(live);
  const { exportPptx } = await import("./pptx.mjs");
  const slug = deliverySlug(live);
  const outputPath = resolve(args.output || join(dirname(livePath), `${slug}.pptx`));
  const result = await exportPptx(live, {
    outputPath,
    htmlFileName: live.delivery?.html_ref ? basename(live.delivery.html_ref) : (live.preview?.html_ref ? basename(live.preview.html_ref) : ""),
    shotsDir: args.shots ? resolve(args.shots) : ""
  });
  history(live, "export", `pptx (${result.slides} slides)`);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, format: "pptx", output: shownPath(result.outputPath), slides: result.slides }, null, 2));
}

async function importLive(args) {
  if (!args.pptx || !args.live) throw new Error("import requires --pptx and --live.");
  const livePath = resolve(args.live);
  const { importPptx } = await import("./pptx.mjs");
  const imported = await importPptx(args.pptx, {
    taskId: args["task-id"],
    mediaDir: join(dirname(livePath), "media"),
    mediaRelPrefix: "media"
  });
  const live = {
    schema: "workflow/live/v3",
    version: VERSION,
    task_id: imported.task_id,
    phase: "draft",
    brief: imported.brief,
    cst: cstBlock(await cstHashes()),
    deck: imported.deck,
    preview: { html_ref: "", html_sha256: "", artifact_sha256: "", checks: { static: {}, browser: {} }, checked_at: null },
    review: { status: "pending", issues: [], summary: "", artifact_sha256: "", reviewed_at: null },
    human: { decision: "pending", notes: "", updated_at: null },
    history: []
  };
  history(live, "import", `pptx (${live.deck.slides.length} slides)`);
  ensureOpikTrace(live);
  recordSpan(live, {
    name: "import",
    type: "tool",
    input: { pptx: shownPath(resolve(args.pptx)) },
    output: { phase: live.phase, slides: live.deck.slides.length }
  });
  await assertLiveValid(live);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, live: shownPath(livePath), phase: live.phase, slides: live.deck.slides.length }, null, 2));
}

async function statusLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const live = await readJson(resolve(args.live));
  console.log(JSON.stringify({
    task_id: live.task_id, version: live.version, phase: live.phase,
    slides: live.deck.slides.length, browser_passed: Boolean(live.preview?.checks?.browser?.passed),
    review: live.review.status, issues: live.review.issues.length,
    human: live.human.decision, preview: live.preview.html_ref, delivery: live.delivery || null
  }, null, 2));
}

async function usageLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  const input = Number(args["input-tokens"] ?? args["prompt-tokens"]) || 0;
  const cached = Number(args["cached-tokens"]) || 0;
  const output = Number(args["output-tokens"] ?? args["completion-tokens"]) || 0;
  const model = args.model || "";
  const provider = args.provider || "";
  live.usage = normalizeUsage({
    inputTokens: input,
    cachedTokens: cached,
    outputTokens: output,
    model,
    provider,
    costCny: Number(args["cost-cny"]) || 0,
    costUsd: args["cost-usd"] !== undefined ? Number(args["cost-usd"]) : null
  });
  history(live, "usage", `${live.usage.total_tokens} tokens${model ? ` (${model})` : ""}`);
  recordSpan(live, {
    name: "llm-usage",
    type: "llm",
    ...(model ? { model } : {}),
    ...(provider ? { provider } : {}),
    usage: {
      prompt_tokens: live.usage.prompt_tokens,
      completion_tokens: live.usage.completion_tokens,
      total_tokens: live.usage.total_tokens,
      cached_tokens: live.usage.cached_tokens
    },
    output: {
      estimated_cost_cny: live.usage.estimated_cost_cny,
      ...(live.usage.estimated_cost_usd !== undefined ? { estimated_cost_usd: live.usage.estimated_cost_usd } : {})
    }
  });
  await assertLiveValid(live);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, usage: live.usage, trace_id: live.opik?.trace_id || null }, null, 2));
}

async function opikExportLive(args) {
  if (!args.live) throw new Error("opik-export requires --live.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertLiveValid(live);
  const payload = buildOpikTracePayload(live);
  const outputPath = resolve(args.output || join(dirname(livePath), "opik-trace.json"));
  await writeJson(outputPath, payload);
  let sync = { uploaded: false, mode: "offline", reason: "Pass --upload with OPIK_API_KEY/OPIK_URL_OVERRIDE to upload." };
  if (args.upload) {
    sync = await syncToOpik(payload);
  }
  console.log(JSON.stringify({
    passed: true,
    output: shownPath(outputPath),
    trace_id: payload.trace.id,
    spans: payload.spans.length,
    feedback_scores: payload.feedback_scores.length,
    sync
  }, null, 2));
}

async function memoryLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const sourceBytes = await readFile(livePath);
  const live = JSON.parse(sourceBytes.toString("utf8"));
  const result = await writeMemoryFile(livePath, live, sourceBytes, Number(args["context-tokens"]) || DEFAULT_CONTEXT_WINDOW_TOKENS);
  const output = args.output ? resolve(args.output) : result.output;
  if (output !== result.output) {
    await mkdir(dirname(output), { recursive: true });
    await copyFile(result.output, output);
  }
  console.log(JSON.stringify({ passed: true, memory: shownPath(output), bytes: result.bytes, pages: live.deck.slides.length }, null, 2));
}

async function resumeLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const contextTokens = Number(args["context-tokens"]) || DEFAULT_CONTEXT_WINDOW_TOKENS;
  const sourceBytes = await readFile(livePath);
  const live = JSON.parse(sourceBytes.toString("utf8"));
  const currentCst = await cstHashes();
  const cstChanged = live.cst?.hashes?.content !== currentCst.content ||
    live.cst?.hashes?.spec !== currentCst.spec ||
    live.cst?.hashes?.template !== currentCst.template;

  if (cstChanged && live.phase !== "draft" && live.phase !== "delivered") {
    live.cst = cstBlock(currentCst);
    resetVerificationState(live, "CST files changed");
    await persistLive(livePath, live);
  }

  const memoryPath = join(dirname(livePath), "memory.json");
  const freshBytes = await readFile(livePath);
  const res = await writeMemoryFile(livePath, live, freshBytes, contextTokens);
  const memory = await readJson(memoryPath);
  const memoryBytes = (await stat(memoryPath)).size;
  const budget = contextBudget(contextTokens);

  console.log(JSON.stringify({
    schema: "courseware/resume/v3",
    task_id: live.task_id,
    phase: live.phase,
    cst_changed: cstChanged,
    memory_ref: shownPath(memoryPath),
    pages: live.deck.slides.length,
    total_issues: memory.history.total_issues,
    open_issues: memory.history.open_issues,
    next_action: {
      draft: "build", building: "build", built: "verify", verified: "review",
      awaiting_human: "feedback", approved: "deliver", delivered: "done", blocked: "inspect"
    }[live.phase] || "status",
    budget: {
      status: memoryBytes > budget.recommended_bytes ? "warn" : "ok",
      memory_bytes: memoryBytes,
      estimated_tokens: Math.ceil(memoryBytes / BYTES_PER_TOKEN_ESTIMATE)
    }
  }, null, 2));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.action) { usage(); return; }
  const handlers = {
    init: initLive, page: pageLive, "patch-slide": patchSlideLive, "patch-meta": patchMetaLive,
    build: buildLive, verify: verifyLive, review: reviewLive, feedback: feedbackLive,
    deliver: deliverLive, export: exportLive, import: importLive,
    status: statusLive, usage: usageLive, "opik-export": opikExportLive, memory: memoryLive, resume: resumeLive
  };
  const fn = handlers[args.action];
  if (!fn) throw new Error(`Unknown action: ${args.action}`);
  await fn(args);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
