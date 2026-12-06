// 统一 CLI：合并原 run-task.mjs 与 build-content.mjs，使用 ajv 校验 live.schema.json。
import process from "node:process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { checkHtmlFile } from "./check.mjs";
import { exportPptx, importPptx } from "./pptx.mjs";

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(SCRIPTS_DIR, "..");
const REPO_ROOT = resolve(SKILL_ROOT, "../..");
const SPEC_PATH = join(SKILL_ROOT, "references/spec.md");
const TEMPLATE_PATH = join(SKILL_ROOT, "assets/TEMPLATE.html");
const SCHEMA_PATH = join(SKILL_ROOT, "assets/live.schema.json");

const VERSION = "2.0";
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

let cachedValidator = null;

async function getLiveValidator() {
  if (!cachedValidator) {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const schema = JSON.parse(await readFile(SCHEMA_PATH, "utf8"));
    cachedValidator = ajv.compile(schema);
  }
  return cachedValidator;
}

function usage() {
  console.error(`Usage:
  node scripts/cli.mjs init --live <live.json> --content <source.json> [--source-html <existing.html>] [--task-id <id>]
  node scripts/cli.mjs build --live <live.json> [--browser mcp|skip]
  node scripts/cli.mjs review --live <live.json> --input <review.json>
  node scripts/cli.mjs feedback --live <live.json> --decision approve|revise|abort [--notes <text>]
  node scripts/cli.mjs deliver --live <live.json> [--publish <dir>] [--formats html,pptx]
  node scripts/cli.mjs export --live <live.json> --format pptx [--shots <dir>] [--output <file.pptx>]
  node scripts/cli.mjs import --pptx <file.pptx> --live <live.json> [--task-id <id>]
  node scripts/cli.mjs status --live <live.json>
  node scripts/cli.mjs usage --live <live.json> --input-tokens <n> [--cached-tokens <n>] [--output-tokens <n>] [--cost-cny <amount>]
  node scripts/cli.mjs memory --live <live.json> [--output <memory.json>] [--context-tokens <n>]
  node scripts/cli.mjs page --live <live.json> (--page <n>|--slide-id <sN>)
  node scripts/cli.mjs resume --live <live.json> [--context-tokens <n>]`);
}

function parseArgs(argv) {
  const args = { action: argv[0], browser: "mcp" };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg.startsWith("--")) {
      const val = argv[++i];
      if (!val) throw new Error(`${arg} requires a value.`);
      args[arg.slice(2)] = val;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

const now = () => new Date().toISOString();
const sha256 = content => createHash("sha256").update(content).digest("hex");
const shownPath = path => relative(process.cwd(), path).replaceAll("\\", "/") || ".";
const safeName = val => String(val).replace(/[\\/:*?"<>|]/g, "_").trim() || "courseware";

function deliverySlug(live) {
  const m = live.deck.metadata;
  return safeName(m.delivery_slug || m.deck_title_en || m.deck_title)
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "courseware";
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const text = `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(path, text, "utf8");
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

function replaceKnownVariables(source, vars) {
  return source.replace(/\{\{([^{}]+)\}\}/g, (orig, rawPath) => {
    const val = valueAt(vars, rawPath.trim());
    return hasValue(val) ? escapeHtml(val) : orig;
  });
}

function parseDeckBlocks(templateSource) {
  const match = templateSource.match(/<template id="deck-blocks">([\s\S]*?)<\/template>/);
  if (!match) throw new Error("Template is missing <template id=\"deck-blocks\">.");
  const blocks = new Map();
  const blockPattern = /<!--@block:(screen-[\w-]+)-->([\s\S]*?)<!--\/@block:\1-->/g;
  for (const item of match[1].matchAll(blockPattern)) {
    blocks.set(item[1], item[2].trim());
  }
  return blocks;
}

function embeddedInstances(slide) {
  const seen = new Set();
  const items = [];
  for (const field of ["body_html", "left_html", "right_html", "visual_html"]) {
    const html = slide[field] || "";
    for (const match of html.matchAll(/data-iw=["']([^"']+)["'][^>]*data-iw-id=["']([^"']+)["']/g)) {
      if (!seen.has(match[2])) {
        seen.add(match[2]);
        items.push({ key: match[1], instance_key: match[2] });
      }
    }
  }
  return items;
}

async function buildDeckHtml(live, outputPath) {
  const templateSource = await readFile(TEMPLATE_PATH, "utf8");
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
    total_padded: String(total).padStart(2, "0")
  };

  const renderedSlides = deck.slides.map((slide, index) => {
    const fragment = blocks.get(slide.type);
    if (!fragment) throw new Error(`Missing template block: ${slide.type}`);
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
  if (deck.style_overrides?.length) {
    const overrides = deck.style_overrides.join("\n").trim();
    html = html.replace(
      "</head>",
      () => `<style data-content-overrides="${VERSION}">\n${overrides}\n</style>\n</head>`
    );
  }
  html = html.replace("<!--@slot:deck-->", () => renderedSlides.join("\n"));
  html = html.replace(
    /\s*<!-- 屏型片段：不渲染；装配时取用，最后整块删除 -->\s*<template id="deck-blocks">[\s\S]*?<\/template>/,
    ""
  );

  if (!/data-iw=["']three["']/.test(html)) {
    html = html
      .replace(/\s*<script type="text\/javascript" data-runtime="three"[^>]*><\/script>/, "")
      .replace(/\s*<script data-runtime="three"[^>]*><\/script>/, "");
  } else {
    const threePath = meta.three_path || relative(
      dirname(outputPath),
      join(REPO_ROOT, "courseware/_assets/vendor/three-0.160.0/three.min.js")
    ).replaceAll("\\", "/");
    html = html.replace(
      /(<script data-runtime="three"[^>]*\bsrc=")[^"]+(")/,
      (_, pre, post) => `${pre}${escapeHtml(threePath)}${post}`
    );
  }

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, "utf8");
}

async function specHashes() {
  return {
    spec: sha256(await readFile(SPEC_PATH)),
    template: sha256(await readFile(TEMPLATE_PATH))
  };
}

const cstBlock = hashes => ({
  spec_ref: "references/spec.md",
  template_ref: "assets/TEMPLATE.html",
  hashes
});

async function validateLive(live) {
  const validate = await getLiveValidator();
  const errors = [];
  if (!validate(live)) {
    for (const err of validate.errors || []) {
      errors.push(`${err.instancePath || "/"} ${err.message}`);
    }
  }
  const deck = live.deck || {};
  for (const key of METADATA_KEYS) {
    if (!deck.metadata?.[key]) errors.push(`deck.metadata.${key} is required`);
  }
  if (Array.isArray(deck.style_overrides) && deck.style_overrides.some(s => /<\/style\s*>/i.test(s))) {
    errors.push("deck.style_overrides must not contain </style>");
  }
  const slides = deck.slides || [];
  let covers = 0;
  const ids = new Set();
  for (const [i, slide] of slides.entries()) {
    if (!slide.id) errors.push(`slide ${i + 1} missing id`);
    else if (ids.has(slide.id)) errors.push(`duplicate slide id: ${slide.id}`);
    ids.add(slide.id);
    if (!SCREENS.has(slide.type)) errors.push(`slide ${slide.id} invalid type: ${slide.type}`);
    if (slide.type === "screen-cover") covers++;
    if (slide.widget || embeddedInstances(slide).length) {
      if (!slide.linked_state) errors.push(`slide ${slide.id} missing linked_state`);
      if (!Array.isArray(slide.linked_components) || slide.linked_components.length < 2) {
        errors.push(`slide ${slide.id} requires >= 2 linked_components`);
      }
    }
  }
  if (covers !== 1) errors.push("exactly one screen-cover is required");
  return errors;
}

function contextBudget(contextTokens = DEFAULT_CONTEXT_WINDOW_TOKENS) {
  const tokens = Math.max(1, Number(contextTokens) || DEFAULT_CONTEXT_WINDOW_TOKENS);
  const effectiveTokens = Math.floor(tokens * CONTEXT_EFFECTIVE_PERCENT / 100);
  return {
    context_window_tokens: tokens,
    effective_context_tokens: effectiveTokens,
    recommended_bytes: Math.floor(effectiveTokens * 0.5 * BYTES_PER_TOKEN_ESTIMATE),
    hard_limit_bytes: Math.ceil(tokens * 1.25 * BYTES_PER_TOKEN_ESTIMATE)
  };
}

function compactMemory(live, livePath, sourceBytes) {
  const issueBySlide = new Map(
    (live.review?.issues || []).filter(i => i.slide_id).map(i => [i.slide_id, i])
  );
  const pages = (live.deck?.slides || []).map((slide, idx) => {
    const interaction = slide.widget?.instance_key || embeddedInstances(slide)[0]?.instance_key || "";
    return {
      page: idx + 1,
      slide_id: slide.id,
      type: slide.type,
      title: slide.title || live.deck.metadata.deck_title,
      ...(slide.title_en ? { title_en: slide.title_en } : {}),
      ...(interaction ? { interaction } : {}),
      ...(slide.linked_components?.length
        ? { linked_components: slide.linked_components.length, linked_state: slide.linked_state }
        : {}),
      status: issueBySlide.has(slide.id) ? "needs_fix" : "ready"
    };
  });
  const decisions = (live.history || []).slice(-20);
  const feedback = (live.history || [])
    .filter(item => item.action === "feedback")
    .slice(-10)
    .map(item => {
      const sep = (item.note || "").indexOf(": ");
      return {
        at: item.at,
        decision: sep >= 0 ? item.note.slice(0, sep) : item.note,
        ...(sep >= 0 ? { notes: item.note.slice(sep + 2) } : {})
      };
    });
  return {
    schema: "courseware/memory/v1",
    version: "1.0",
    task_id: live.task_id,
    phase: live.phase,
    updated_at: now(),
    task: {
      request: live.brief?.request || live.brief?.objective || live.task_id,
      objective: live.brief.objective,
      audience: live.brief.audience,
      scope: live.brief.scope,
      delivery: live.brief.delivery,
      constraints: (live.brief.constraints || []).slice(0, 12)
    },
    history: {
      summary: `${live.deck.slides.length} 页；阶段 ${live.phase}；${live.review?.issues?.length || 0} 个审查问题`,
      decisions,
      feedback,
      open_issues: (live.review?.issues || []).slice(0, 8).map(i => ({
        id: i.id,
        severity: i.severity,
        ...(i.slide_id ? { slide_id: i.slide_id } : {}),
        message: i.message
      }))
    },
    pages,
    content: {
      ref: shownPath(livePath),
      sha256: sha256(sourceBytes),
      slides: live.deck.slides.length,
      version: live.deck.metadata.deck_version,
      theme: live.deck.theme,
      learning_outcomes: live.deck.content.learning_outcomes.length,
      sources: live.deck.content.sources.length,
      cst: live.cst.hashes
    },
    usage: live.usage || {
      input_tokens: 0, cached_tokens: 0, output_tokens: 0, total_tokens: 0, estimated_cost_cny: 0
    }
  };
}

async function writeMemoryFile(livePath, live, sourceBytes = null, contextTokens = DEFAULT_CONTEXT_WINDOW_TOKENS) {
  const bytes = sourceBytes || await readFile(livePath);
  const text = `${JSON.stringify(compactMemory(live, livePath, bytes), null, 2)}\n`;
  const size = Buffer.byteLength(text);
  const budget = contextBudget(contextTokens);
  if (size > budget.hard_limit_bytes) {
    throw new Error(`memory.json exceeds hard limit (${size}/${budget.hard_limit_bytes} bytes).`);
  }
  if (/"(?:body_html|left_html|right_html|visual_html)"\s*:/.test(text)) {
    throw new Error("memory.json must not contain HTML source fields.");
  }
  const output = join(dirname(livePath), "memory.json");
  await writeFile(output, text, "utf8");
  return { output, bytes: size, budget };
}

async function persistLive(livePath, live) {
  const text = await writeJson(livePath, live);
  await writeMemoryFile(livePath, live, Buffer.from(text));
}

const history = (live, action, note = "") => {
  live.history.push({ at: now(), action, ...(note ? { note } : {}) });
};

async function assertSchemaValid(live) {
  const validate = await getLiveValidator();
  if (!validate(live)) {
    const errs = (validate.errors || []).map(err => `${err.instancePath || "/"} ${err.message}`);
    throw new Error(`Invalid live.json schema:\n- ${errs.join("\n- ")}`);
  }
}

async function assertValid(live) {
  const errors = await validateLive(live);
  if (errors.length) throw new Error(`Invalid live.json:\n- ${errors.join("\n- ")}`);
}

async function initLive(args) {
  if (!args.live || !args.content) throw new Error("init requires --live and --content.");
  const source = await readJson(resolve(args.content));
  const legacy = source.schema === "workflow/task-content/v1";
  const taskId = args["task-id"] || source.task_id;
  if (!taskId) throw new Error("Task id is required.");
  const live = {
    schema: "workflow/live/v2",
    version: VERSION,
    task_id: taskId,
    phase: "draft",
    brief: source.brief,
    cst: cstBlock(await specHashes()),
    deck: legacy ? {
      theme: source.theme,
      metadata: source.metadata,
      content: source.content,
      interaction: source.interaction_review || null,
      style_overrides: source.style_overrides || [],
      slides: source.slides
    } : source.deck,
    review: { status: "pending", issues: [], summary: "", artifact_sha256: "", reviewed_at: null },
    human: { decision: "pending", notes: "", updated_at: null },
    preview: {
      html_ref: "", html_sha256: "", artifact_sha256: "",
      checks: { static: {}, browser: {} }, checked_at: null
    },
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
  await assertSchemaValid(live);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, live: shownPath(livePath), phase: live.phase, cst: live.cst }, null, 2));
}

async function buildLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertValid(live);
  live.cst = cstBlock(await specHashes());
  live.phase = "building";
  history(live, "build:start");
  await persistLive(livePath, live);

  const previewPath = join(dirname(livePath), "preview.html");
  await buildDeckHtml(live, previewPath);
  if (live.source?.working_ref) {
    await copyFile(previewPath, resolve(live.source.working_ref));
  }

  const staticReport = await checkHtmlFile(previewPath);
  const browserReport = args.browser === "skip"
    ? { passed: null, skipped: true, reason: "Browser check disabled with --browser skip" }
    : {
      passed: null,
      skipped: true,
      mode: "chrome-devtools-mcp",
      checked_file: shownPath(previewPath),
      reason: "Run runtime verification via chrome-devtools MCP against preview.html."
    };

  const previewBytes = await readFile(previewPath);
  const artifactSha256 = sha256(Buffer.concat([
    Buffer.from(JSON.stringify(live.deck)),
    await readFile(SPEC_PATH),
    await readFile(TEMPLATE_PATH),
    previewBytes,
    Buffer.from(JSON.stringify(staticReport))
  ]));

  live.preview = {
    html_ref: shownPath(previewPath),
    html_sha256: sha256(previewBytes),
    artifact_sha256: artifactSha256,
    checks: { static: staticReport, browser: browserReport },
    checked_at: now()
  };
  live.review = { status: "pending", issues: [], summary: "", artifact_sha256: "", reviewed_at: null };
  live.human = { decision: "pending", notes: "", updated_at: null };
  live.phase = staticReport.passed ? "review_pending" : "blocked";
  history(live, "build:done", staticReport.passed ? "static passed" : "static failed");
  await persistLive(livePath, live);

  console.log(JSON.stringify({
    passed: staticReport.passed,
    phase: live.phase,
    preview: live.preview.html_ref,
    artifact_sha256: artifactSha256,
    static: staticReport,
    browser: browserReport
  }, null, 2));
  if (!staticReport.passed) process.exitCode = 1;
}

async function reviewLive(args) {
  if (!args.live || !args.input) throw new Error("review requires --live and --input.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertValid(live);
  if (!live.preview.artifact_sha256) throw new Error("Build preview before review.");
  const patch = await readJson(resolve(args.input));
  if (patch.schema !== "workflow/review-patch/v2") throw new Error("Review patch schema must be workflow/review-patch/v2.");
  if (patch.artifact_sha256 !== live.preview.artifact_sha256) throw new Error("Review patch artifact_sha256 does not match current preview.");
  const issues = (patch.issues || [])
    .map((issue, idx) => ({
      id: issue.id || `R-${idx + 1}`,
      severity: issue.severity || "medium",
      area: issue.area || "visual",
      ...(issue.slide_id ? { slide_id: issue.slide_id } : {}),
      message: issue.message,
      suggestion: issue.suggestion || "按问题描述修改"
    }))
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9))
    .slice(0, 8);
  live.review = {
    status: issues.length ? "needs_revision" : "pass",
    issues,
    summary: patch.summary || "",
    artifact_sha256: patch.artifact_sha256,
    reviewed_at: now()
  };
  live.phase = "awaiting_human";
  history(live, "review", `${issues.length} issues`);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, phase: live.phase, live: shownPath(livePath), issues }, null, 2));
}

async function feedbackLive(args) {
  if (!args.live || !args.decision) throw new Error("feedback requires --live and --decision.");
  if (!["approve", "revise", "abort"].includes(args.decision)) throw new Error("decision must be approve, revise, or abort.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertValid(live);
  live.human = { decision: args.decision, notes: args.notes || "", updated_at: now() };
  live.phase = args.decision === "approve" ? "approved" : args.decision === "revise" ? "draft" : "blocked";
  history(live, "feedback", `${args.decision}${args.notes ? `: ${args.notes}` : ""}`);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, phase: live.phase, live: shownPath(livePath) }, null, 2));
}

async function deliverLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertValid(live);
  if (live.human.decision !== "approve" || live.phase !== "approved") {
    throw new Error("deliver requires an approved live.json.");
  }
  const slug = deliverySlug(live);
  const publishDir = resolve(args.publish || join(REPO_ROOT, "courseware", slug));
  const previewPath = resolve(live.preview.html_ref);
  const targetHtml = join(publishDir, `${slug}.html`);
  const tempHtml = join(publishDir, `.${live.task_id}.promote.html`);
  let html = await readFile(previewPath, "utf8");
  if (/data-runtime=["']three["']/.test(html)) {
    const vendor = join(REPO_ROOT, "courseware/_assets/vendor/three-0.160.0/three.min.js");
    const oldSrc = live.deck.metadata.three_path || relative(dirname(previewPath), vendor).replaceAll("\\", "/");
    const newSrc = live.deck.metadata.three_path || relative(publishDir, vendor).replaceAll("\\", "/");
    html = html.replace(/<script\b[^>]*\bdata-runtime=["']three["'][^>]*>/i, tag =>
      tag.replace(/(\bsrc=["'])([^"']+)(["'])/i, (full, pre, src, post) => (src === oldSrc ? `${pre}${newSrc}${post}` : full))
    );
  }
  await mkdir(publishDir, { recursive: true });
  await writeFile(tempHtml, html, "utf8");
  const report = await checkHtmlFile(tempHtml);
  if (!report.passed) {
    await rm(tempHtml, { force: true });
    throw new Error("Promoted HTML failed static validation.");
  }
  await copyFile(tempHtml, targetHtml);
  await rm(tempHtml, { force: true });

  const markdownPath = join(publishDir, `content_${slug}.md`);
  const jsonPath = join(publishDir, `content_${slug}.json`);
  live.phase = "delivered";
  live.delivery = {
    html_ref: shownPath(targetHtml),
    json_ref: shownPath(jsonPath),
    markdown_ref: shownPath(markdownPath),
    delivered_at: now()
  };
  history(live, "deliver");
  await persistLive(livePath, live);

  const meta = live.deck.metadata;
  const htmlSha = sha256(await readFile(targetHtml));
  const md = `# ${meta.deck_title} — 课件内容与交付说明\n\n` +
    `| 项目 | 内容 |\n| --- | --- |\n| Workflow | ${VERSION} |\n| 课件版本 | ${meta.deck_version} |\n` +
    (meta.discipline ? `| 学科 | ${meta.discipline} |\n` : "") +
    `| 课程 | ${meta.course} |\n| 章节 | ${meta.chapter} |\n| 页数 | ${live.deck.slides.length} |\n` +
    `| 基础审查 | ${live.review.status} |\n| 人工决定 | ${live.human.decision} |\n\n` +
    `## 页面结构\n\n| 页码 | 屏 ID | 屏型 | 标题 |\n| ---: | --- | --- | --- |\n` +
    live.deck.slides.map((s, i) => `| ${i + 1} | ${s.id} | ${s.type} | ${s.title || meta.deck_title} |`).join("\n") +
    `\n\n## 交付校验\n\n- HTML SHA-256: \`${htmlSha}\`\n- Spec: \`${live.cst.hashes.spec}\`\n- Template: \`${live.cst.hashes.template}\`\n`;
  await writeFile(markdownPath, md, "utf8");
  await writeFile(jsonPath, `${JSON.stringify(live, null, 2)}\n`, "utf8");

  const formats = String(args.formats || "html").split(",").map(s => s.trim().toLowerCase());
  let pptxResult = null;
  if (formats.includes("pptx")) {
    const pptxOut = join(publishDir, `${slug}.pptx`);
    pptxResult = await exportPptx(live, {
      outputPath: pptxOut,
      htmlFileName: `${slug}.html`,
      shotsDir: args.shots ? resolve(args.shots) : ""
    });
  }
  console.log(JSON.stringify({
    passed: true,
    phase: live.phase,
    delivered: live.delivery,
    ...(pptxResult ? { pptx: shownPath(pptxResult.outputPath) } : {})
  }, null, 2));
}

async function exportLive(args) {
  if (!args.live) throw new Error("export requires --live.");
  const format = (args.format || "pptx").toLowerCase();
  if (format !== "pptx") throw new Error(`Unsupported export format: ${format}`);
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  await assertValid(live);
  const slug = deliverySlug(live);
  const outputPath = resolve(args.output || join(dirname(livePath), `${slug}.pptx`));
  const result = await exportPptx(live, {
    outputPath,
    htmlFileName: live.delivery?.html_ref ? basename(live.delivery.html_ref) : (live.preview?.html_ref ? basename(live.preview.html_ref) : ""),
    shotsDir: args.shots ? resolve(args.shots) : ""
  });
  history(live, "export", `pptx (${result.slides} slides)`);
  await persistLive(livePath, live);
  console.log(JSON.stringify({
    passed: true,
    format: "pptx",
    output: shownPath(result.outputPath),
    slides: result.slides,
    stepFrameSlides: result.stepFrameSlides,
    timingInjected: result.timingInjected
  }, null, 2));
}

async function importLive(args) {
  if (!args.pptx || !args.live) throw new Error("import requires --pptx and --live.");
  const livePath = resolve(args.live);
  const mediaDir = join(dirname(livePath), "media");
  const imported = await importPptx(args.pptx, {
    taskId: args["task-id"],
    mediaDir,
    mediaRelPrefix: "media"
  });
  const live = {
    schema: "workflow/live/v2",
    version: VERSION,
    task_id: imported.task_id,
    phase: "draft",
    brief: imported.brief,
    cst: cstBlock(await specHashes()),
    deck: imported.deck,
    review: { status: "pending", issues: [], summary: "", artifact_sha256: "", reviewed_at: null },
    human: { decision: "pending", notes: "", updated_at: null },
    preview: {
      html_ref: "", html_sha256: "", artifact_sha256: "",
      checks: { static: {}, browser: {} }, checked_at: null
    },
    history: []
  };
  history(live, "import", `pptx (${live.deck.slides.length} slides)`);
  await assertSchemaValid(live);
  await persistLive(livePath, live);
  console.log(JSON.stringify({
    passed: true,
    live: shownPath(livePath),
    phase: live.phase,
    slides: live.deck.slides.length
  }, null, 2));
}

async function statusLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const live = await readJson(resolve(args.live));
  console.log(JSON.stringify({
    task_id: live.task_id, version: live.version, phase: live.phase,
    slides: live.deck.slides.length, review: live.review.status,
    issues: live.review.issues.length, human: live.human.decision,
    preview: live.preview.html_ref, delivery: live.delivery || null
  }, null, 2));
}

async function usageLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const live = await readJson(livePath);
  const input = Number(args["input-tokens"]) || 0;
  const cached = Number(args["cached-tokens"]) || 0;
  const output = Number(args["output-tokens"]) || 0;
  live.usage = {
    input_tokens: input, cached_tokens: cached, output_tokens: output,
    total_tokens: input + output, estimated_cost_cny: Number(args["cost-cny"]) || 0
  };
  history(live, "usage", `${input + output} tokens`);
  await persistLive(livePath, live);
  console.log(JSON.stringify({ passed: true, usage: live.usage }, null, 2));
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
  console.log(JSON.stringify({
    passed: true, memory: shownPath(output), bytes: result.bytes,
    pages: live.deck.slides.length, content_ref: shownPath(livePath), budget: result.budget
  }, null, 2));
}

async function pageLive(args) {
  if (!args.live || (!args.page && !args["slide-id"])) throw new Error("page requires --live and either --page or --slide-id.");
  const live = await readJson(resolve(args.live));
  const slides = live.deck?.slides || [];
  const index = args["slide-id"] ? slides.findIndex(s => s.id === args["slide-id"]) : Number(args.page) - 1;
  if (!slides[index]) throw new Error("Requested page was not found.");
  console.log(JSON.stringify({ schema: "courseware/page-context/v1", task_id: live.task_id, page: index + 1, slide: slides[index] }, null, 2));
}

async function resumeLive(args) {
  if (!args.live) throw new Error("--live is required.");
  const livePath = resolve(args.live);
  const contextTokens = Number(args["context-tokens"]) || DEFAULT_CONTEXT_WINDOW_TOKENS;
  const sourceBytes = await readFile(livePath);
  const live = JSON.parse(sourceBytes.toString("utf8"));
  const memoryPath = join(dirname(livePath), "memory.json");
  const currentSpec = await specHashes();
  let memory = null;
  try { memory = await readJson(memoryPath); } catch { /* regenerate */ }
  const stale = !memory || memory.schema !== "courseware/memory/v1" || memory.task_id !== live.task_id ||
    memory.content?.sha256 !== sha256(sourceBytes) ||
    memory.content?.cst?.spec !== currentSpec.spec ||
    memory.content?.cst?.template !== currentSpec.template;
  if (stale) {
    await writeMemoryFile(livePath, live, sourceBytes, contextTokens);
    memory = await readJson(memoryPath);
  }
  const memoryBytes = (await stat(memoryPath)).size;
  const pageBytes = Buffer.byteLength(JSON.stringify(memory.pages));
  const budget = contextBudget(contextTokens);
  console.log(JSON.stringify({
    schema: "courseware/resume/v1", task_id: live.task_id, phase: live.phase, refreshed: stale,
    memory_ref: shownPath(memoryPath), content_ref: memory.content.ref, content_sha256: memory.content.sha256,
    pages: live.deck.slides.length, request: memory.task.request, history_summary: memory.history.summary,
    open_issues: memory.history.open_issues, preview: live.preview?.html_ref || "",
    next_action: { draft: "build", building: "build", review_pending: "review", awaiting_human: "feedback", approved: "deliver", delivered: "done", blocked: "inspect" }[live.phase] || "status",
    budget: {
      status: memoryBytes > budget.recommended_bytes ? "warn" : "ok",
      memory_bytes: memoryBytes, ...budget,
      average_page_bytes: Math.ceil(pageBytes / Math.max(1, memory.pages.length)),
      estimated_tokens: Math.ceil(memoryBytes / BYTES_PER_TOKEN_ESTIMATE)
    }
  }, null, 2));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.action) { usage(); return; }
  const handlers = {
    init: initLive, build: buildLive, review: reviewLive, feedback: feedbackLive,
    deliver: deliverLive, export: exportLive, import: importLive,
    status: statusLive, usage: usageLive, memory: memoryLive,
    page: pageLive, resume: resumeLive
  };
  const fn = handlers[args.action];
  if (!fn) throw new Error(`Unknown action: ${args.action}`);
  await fn(args);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
