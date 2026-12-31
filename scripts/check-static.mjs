// 确定性静态审计引擎：优先使用 cheerio，缺失时自动降级为零依赖内置检查器。
import process from "node:process";
import vm from "node:vm";
import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";

let cheerioMod = null;
let cheerioChecked = false;
async function getCheerio() {
  if (!cheerioChecked) {
    cheerioChecked = true;
    try {
      cheerioMod = await import("cheerio");
    } catch {
      cheerioMod = null;
    }
  }
  return cheerioMod;
}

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

async function expand(targetPath) {
  const info = await stat(targetPath);
  if (info.isFile()) return [resolve(targetPath)];
  const entries = await readdir(targetPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "_archive" || entry.name === "previews") continue;
    const child = join(targetPath, entry.name);
    if (entry.isDirectory()) files.push(...await expand(child));
    else if (extname(entry.name).toLowerCase() === ".html") files.push(resolve(child));
  }
  return files;
}

function stripNonContent(html) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<pre\b[\s\S]*?<\/pre>/gi, "")
    .replace(/<code\b[\s\S]*?<\/code>/gi, "");
}

function checkCommonRules(text, display, errors) {
  if (!/<html\b[^>]*\blang=["'][^"']+["']/i.test(text)) errors.push("html lang is missing");
  if (!/<meta\b[^>]*\bcharset=["']?utf-8/i.test(text)) errors.push("UTF-8 charset is missing");
  if (text.includes("\r\n")) errors.push("CRLF line endings are not portable (must use LF)");

  // 跨平台绝对路径泄露检查（file://、任意 Windows 盘符、/home/、/Users/）
  if (/(?:file:\/\/|[A-Za-z]:\\\\|\/home\/|\/Users\/)/.test(text)) {
    errors.push("absolute local path found");
  }

  for (const [needle, label] of [
    ["<!--@block:", "block marker"],
    ["<!--@body", "body marker"],
    ["<!--@slot:", "slot marker"],
    ['id="deck-blocks"', "deck block template"]
  ]) {
    if (text.includes(needle)) errors.push(`${label} remains`);
  }

  const stripped = stripNonContent(text);
  if (stripped.includes("{{")) {
    errors.push("template variable marker remains");
  }

  // 画布清晰度与零位图缩放红线（检查样式与脚本）
  const styles = [...text.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)];
  const allCss = styles.map(m => m[2]).join("\n");
  if (!/container-type\s*:\s*size/i.test(allCss) || !/--u\s*:/i.test(allCss)) {
    errors.push("missing container-query vector scaling (container-type: size and --u)");
  }
  if (/(?:^|\n)\s*(?:#stage|\.stage)\s*\{[^}]*(?:width\s*:\s*var\(--w\)|transform-origin\s*:)/i.test(allCss)) {
    errors.push("legacy bitmap stage scaling detected (.stage width: var(--w) or transform-origin)");
  }
  if (/\.slide\s*\{[^}]*transform\s*:\s*scale\(/i.test(allCss)) {
    errors.push("slide transform: scale() is disallowed (causes text resampling blur)");
  }
  if (/(?:-webkit-)?backdrop-filter\s*:\s*(?!none\b)[a-z]/i.test(allCss)) {
    errors.push("backdrop-filter is disallowed on text-bearing lab panels");
  }
  if (/@keyframes\s+titleRise\b/i.test(allCss)) {
    errors.push("deprecated vertical titleRise animation found (use opacity-only cwTextFadeIn)");
  }
  for (const [, attrs, cssBody] of styles) {
    const cssNoComments = cssBody.replace(/\/\*[\s\S]*?\*\//g, "");
    if (/data-content-overrides/i.test(attrs) && /!important/i.test(cssNoComments)) {
      errors.push("content style_overrides must not use !important");
    }
  }
  const scriptMatches = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const scripts = scriptMatches.map(m => m[2]).join("\n");
  if (/stage\.style\.transform\s*=.*scale\(/i.test(scripts)) {
    errors.push("JS bitmap stage.style.transform scale() is disallowed");
  }
  scriptMatches.forEach((m, i) => {
    const attrs = m[1] || "";
    const code = m[2] || "";
    if (!code.trim() || /\bsrc=/i.test(attrs)) return;
    if (/\btype=["'](?!text\/javascript|application\/javascript|module)[^"']+["']/i.test(attrs)) return;
    try {
      new vm.Script(code, { filename: `inline-script-${i}.js` });
    } catch (err) {
      errors.push(`inline script #${i + 1} JS syntax error: ${err.message}`);
    }
  });

  // SVG <title> 悬浮提示、非法 stroke-dasharray 与废弃双语补丁类拦截
  const bodyNoScriptStyle = text
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "");
  if (/<svg\b[\s\S]*?<title\b/i.test(bodyNoScriptStyle)) {
    errors.push("SVG <title> is disallowed (use aria-label + <desc> instead)");
  }
  if (/\bstroke-dasharray=["'](?:true|false)["']/i.test(bodyNoScriptStyle)) {
    errors.push('invalid SVG stroke-dasharray="true|false" (use numeric lengths or "none")');
  }
  for (const m of bodyNoScriptStyle.matchAll(/<[a-z][^>]*>/gi)) {
    const tag = m[0];
    const hasZh = /\sdata-lang-zh\s*=/i.test(tag);
    const hasEn = /\sdata-lang-en\s*=/i.test(tag);
    if (hasZh !== hasEn) {
      errors.push("data-lang-zh and data-lang-en must be paired on the same element");
      break;
    }
  }
  const hasDeprecatedBilingualClass = [...bodyNoScriptStyle.matchAll(/\bclass=["']([^"']+)["']/gi)].some(m =>
    m[1].trim().split(/\s+/).some(tok => tok === "zh" || tok === "en" || tok === "intro-merged")
  );
  if (hasDeprecatedBilingualClass) {
    errors.push("deprecated bilingual class (.zh/.en/.intro-merged) found; use .header-zh/en and .inline-zh/en");
  }
}

function fallbackDomAudit(text, display, errors, warnings) {
  const versionMatch = text.match(/<meta\b[^>]*name=["']courseware-workflow["'][^>]*content=["']([^"']+)["']/i);
  const workflowVersion = versionMatch ? versionMatch[1] : "";
  const workflowManaged = Boolean(workflowVersion);
  if (workflowManaged && workflowVersion !== "3.2.1") {
    errors.push(`workflow version must be 3.2.1, found ${workflowVersion}`);
  }

  const bodyOnly = text.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<style\b[\s\S]*?<\/style>/gi, "");
  if (/\sstyle=["'][^"']*["']/i.test(bodyOnly)) errors.push("inline style attribute found");

  // 统计 id 重复
  const idCounts = new Map();
  for (const m of bodyOnly.matchAll(/\bid=["']([^"']+)["']/g)) {
    idCounts.set(m[1], (idCounts.get(m[1]) || 0) + 1);
  }
  for (const [id, count] of idCounts) {
    if (count > 1) errors.push(`duplicate id: ${id}`);
  }

  // 统计 data-iw 与 data-iw-id
  const iwCounts = new Map();
  for (const m of bodyOnly.matchAll(/<[^>]*\bdata-iw=["']([^"']+)["'][^>]*>/g)) {
    const idMatch = m[0].match(/\bdata-iw-id=["']([^"']+)["']/);
    if (!idMatch) errors.push(`data-iw="${m[1]}" is missing data-iw-id`);
    else iwCounts.set(idMatch[1], (iwCounts.get(idMatch[1]) || 0) + 1);
  }
  for (const [key, count] of iwCounts) {
    if (count > 1) errors.push(`duplicate data-iw-id: ${key}`);
  }

  // 统计 slide 与双语属性及单屏 .hl-mark 数量上限
  const slideBlocks = [...bodyOnly.matchAll(/<section\b([^>]*\bclass=["'][^"']*\bslide\b[^"']*["'][^>]*)>([\s\S]*?)<\/section>/gi)];
  const slideTags = slideBlocks.map(m => [m[0]]);
  slideBlocks.forEach((m, idx) => {
    const tag = m[1];
    const inner = m[2];
    if (!/\bdata-title-zh=["'][^"']+["']/.test(tag) || !/\bdata-title-en=["'][^"']+["']/.test(tag)) {
      const msg = `slide ${idx + 1} is missing bilingual data-title attributes`;
      if (workflowManaged) errors.push(msg);
      else warnings.push(msg);
    }
    const zhOnly = inner
      .replace(/<div\b[^>]*class=["'][^"']*\bheader-en\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, "")
      .replace(/<span\b[^>]*class=["'][^"']*\binline-en\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, "");
    const hlMatches = zhOnly.match(/\bclass=["'][^"']*\bhl-mark\b[^"']*["']/gi) || [];
    if (hlMatches.length > 2) {
      errors.push(`slide ${idx + 1} exceeds maximum 2 .hl-mark highlights`);
    }
    if (/\bdata-iw=["'][^"']+["']/.test(inner)) {
      const linkedMatch = tag.match(/\bdata-linked-count=["'](\d+)["']/);
      const linkedCount = linkedMatch ? Number(linkedMatch[1]) : 0;
      if (workflowManaged && linkedCount > 0 && linkedCount < 2) {
        errors.push(`slide ${idx + 1} has fewer than 2 linked_components`);
      }
    }
  });

  // 远程资源与本地资源存在性检查
  for (const m of bodyOnly.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) {
    const ref = m[1];
    if (!ref || ref.startsWith("#") || ref.startsWith("data:") || ref.startsWith("mailto:")) continue;
    if (/^https?:\/\//i.test(ref)) {
      errors.push(`remote runtime asset is not allowed: ${ref}`);
      continue;
    }
    const cleanRef = ref.split("#")[0].split("?")[0];
    if (cleanRef && !existsSync(resolve(dirname(display), cleanRef))) {
      errors.push(`missing local asset: ${ref}`);
    }
  }

  return {
    slides: slideTags.length,
    sections: (bodyOnly.match(/<section\b/gi) || []).length,
    interactiveSlides: iwCounts.size
  };
}

export async function checkHtmlFile(file) {
  const display = resolve(file);
  const text = await readFile(display, "utf8");
  const errors = [];
  const warnings = [];

  checkCommonRules(text, display, errors);

  const cheerio = await getCheerio();
  let stats;
  if (cheerio) {
    const $ = cheerio.load(text);
    const workflowVersion = $('meta[name="courseware-workflow"]').attr("content") || "";
    const workflowManaged = Boolean(workflowVersion);
    if (workflowManaged && workflowVersion !== "3.2.1") {
      errors.push(`workflow version must be 3.2.1, found ${workflowVersion}`);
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
      const $zhClone = $slide.clone();
      $zhClone.find(".header-en, .inline-en, .body-en").remove();
      if ($zhClone.find(".hl-mark").length > 2) {
        errors.push(`slide ${idx + 1} exceeds maximum 2 .hl-mark highlights`);
      }
      if ($slide.find("[data-iw]").length > 0) {
        interactiveSlides++;
        const linkedCount = Number($slide.attr("data-linked-count") || 0);
        if (workflowManaged && linkedCount > 0 && linkedCount < 2) {
          errors.push(`slide ${idx + 1} has fewer than 2 linked_components`);
        }
      }
    });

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

    stats = { slides: slides.length, sections: $("section").length, interactiveSlides };
  } else {
    stats = fallbackDomAudit(text, display, errors, warnings);
  }

  const relDisplay = relative(process.cwd(), display).replaceAll("\\", "/");
  return {
    path: relDisplay,
    relativePath: relDisplay,
    engine: cheerio ? "cheerio" : "builtin",
    passed: errors.length === 0,
    ...stats,
    errors,
    warnings
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.files.length) {
    console.error("Usage: node scripts/check-static.mjs <html-or-dir> [...] [--static-only] [--json]");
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
      const rel = relative(process.cwd(), file).replaceAll("\\", "/");
      results.push({ path: rel, relativePath: rel, passed: false, errors: [error.message], warnings: [] });
    }
  }
  const passed = results.every(r => r.passed);
  const payload = { passed, files: results };
  if (args.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    for (const r of results) {
      console.log(`${r.passed ? "PASS" : "FAIL"} ${r.relativePath} (${r.engine})`);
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
