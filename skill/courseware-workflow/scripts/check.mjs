// 使用 cheerio 执行确定性静态检查；真实浏览器验收交由 chrome-devtools MCP。
import process from "node:process";
import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import * as cheerio from "cheerio";

function parseArgs(argv) {
  const result = { files: [], json: false, staticOnly: false };
  for (const arg of argv) {
    if (arg === "--json") result.json = true;
    else if (arg === "--static-only") result.staticOnly = true;
    else if (arg === "--help" || arg === "-h") result.help = true;
    else result.files.push(arg);
  }
  return result;
}

async function expand(path) {
  const info = await stat(path);
  if (info.isFile()) return [resolve(path)];
  const entries = await readdir(path, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "_archive" || entry.name === "previews") continue;
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...await expand(child));
    else if (extname(entry.name).toLowerCase() === ".html") files.push(resolve(child));
  }
  return files;
}

export async function checkHtmlFile(file) {
  const display = resolve(file);
  const text = await readFile(display, "utf8");
  const errors = [];
  const warnings = [];
  const $ = cheerio.load(text);

  const workflowVersion = $('meta[name="courseware-workflow"]').attr("content") || "";
  const workflowManaged = Boolean(workflowVersion);

  if (!$("html").attr("lang")) errors.push("html lang is missing");
  if (!/<meta\b[^>]*\bcharset=["']?utf-8/i.test(text)) errors.push("UTF-8 charset is missing");
  if (text.includes("\r\n")) errors.push("CRLF line endings are not portable");

  const localProtocol = "file:" + "//";
  const unixHome = "/" + "home/";
  const windowsRoot = "C:" + "\\\\";
  if (text.includes(localProtocol) || text.includes(unixHome) || text.includes(windowsRoot)) {
    errors.push("absolute local path found");
  }

  if (workflowManaged && workflowVersion !== "2.0") {
    errors.push(`workflow version must be 2.0, found ${workflowVersion || "none"}`);
  }

  const $forMustache = cheerio.load(text);
  $forMustache("script, style, pre, code").remove();
  if ($forMustache.root().text().includes("{{") || /<[a-z][^>]*\{\{/i.test($forMustache.html())) {
    errors.push("template variable marker remains");
  }

  for (const [needle, label] of [
    ["<!--@block:", "block marker"],
    ["<!--@body", "body marker"],
    ["<!--@slot:", "slot marker"],
    ['id="deck-blocks"', "deck block template"]
  ]) {
    if (text.includes(needle)) errors.push(`${label} remains`);
  }

  if ($("[style]").length > 0) errors.push("inline style attribute found");
  if ($("section section").length > 0) errors.push("nested section element found");
  if ($("[data-iw] [data-iw]").length > 0) {
    errors.push(`nested data-iw root found: ${$("[data-iw] [data-iw]").first().attr("data-iw")}`);
  }

  const idCounts = new Map();
  $("[id]").each((_, el) => {
    const id = $(el).attr("id");
    if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
  });
  for (const [id, count] of idCounts) {
    if (count > 1) errors.push(`duplicate id: ${id}`);
  }

  const iwCounts = new Map();
  $("[data-iw]").each((_, el) => {
    const key = $(el).attr("data-iw-id");
    if (!key) errors.push(`data-iw="${$(el).attr("data-iw")}" is missing data-iw-id`);
    else iwCounts.set(key, (iwCounts.get(key) || 0) + 1);
  });
  for (const [key, count] of iwCounts) {
    if (count > 1) errors.push(`duplicate data-iw-id: ${key}`);
  }

  const slides = $("section.slide");
  let interactiveSlides = 0;
  slides.each((idx, el) => {
    const $slide = $(el);
    if (!$slide.attr("data-title-zh") || !$slide.attr("data-title-en")) {
      const msg = `slide ${idx + 1} is missing bilingual data-title attributes`;
      if (workflowManaged) errors.push(msg);
      else warnings.push(msg);
    }
    if ($slide.find("[data-iw]").length > 0) {
      interactiveSlides++;
      const linkedCount = Number($slide.attr("data-linked-count") || 0);
      if (workflowManaged && linkedCount > 0 && linkedCount < 2) {
        errors.push(`slide ${idx + 1} has fewer than 2 linked_components`);
      }
    }
  });

  if (slides.length > 0 && $(".foot").length < slides.length) {
    warnings.push(`only ${$(".foot").length}/${slides.length} slides have a footer`);
  }

  $("[src], link[href]").each((_, el) => {
    const ref = $(el).attr("src") || $(el).attr("href") || "";
    if (!ref || ref.startsWith("#") || ref.startsWith("data:")) return;
    if (/^https?:\/\//i.test(ref)) {
      errors.push(`remote runtime asset is not allowed: ${ref}`);
      return;
    }
    const cleanRef = ref.split("#")[0].split("?")[0];
    if (cleanRef && !existsSync(resolve(dirname(display), cleanRef))) {
      errors.push(`missing local asset: ${ref}`);
    }
  });

  return {
    path: display,
    relativePath: relative(process.cwd(), display),
    passed: errors.length === 0,
    slides: slides.length,
    sections: $("section").length,
    interactiveSlides,
    errors,
    warnings
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.files.length) {
    console.error("Usage: node scripts/check.mjs <html-or-dir> [...] [--static-only] [--json]");
    process.exitCode = args.help ? 0 : 1;
    return;
  }

  const files = [];
  for (const target of args.files) files.push(...await expand(resolve(target)));
  const results = [];
  for (const file of files) {
    try {
      results.push(await checkHtmlFile(file));
    } catch (error) {
      results.push({ path: file, passed: false, errors: [error.message], warnings: [] });
    }
  }
  const passed = results.every(r => r.passed);
  const payload = {
    passed,
    files: results,
    ...(args.staticOnly ? {} : {
      browser: {
        mode: "chrome-devtools-mcp",
        hint: "Use chrome-devtools MCP tools (new_page/navigate_page/evaluate_script/list_console_messages) on preview.html for runtime audit."
      }
    })
  };

  if (args.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    for (const r of results) {
      console.log(`${r.passed ? "PASS" : "FAIL"} ${r.relativePath}`);
      for (const err of r.errors) console.log(`  error: ${err}`);
      for (const warn of r.warnings) console.log(`  warning: ${warn}`);
    }
  }
  if (!passed) process.exitCode = 1;
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isEntry) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
