// Batch evaluation metrics & Opik Dataset/Experiment runner (Node.js 20+ built-ins only)
import process from "node:process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkHtmlFile } from "./check-static.mjs";
import { generateUuidV7, getOpikConfig, syncExperimentToOpik } from "./opik-adapter.mjs";

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPTS_DIR, "..");

function parseArgs(argv) {
  const args = {
    targets: [],
    dataset: "",
    experiment: "",
    model: "",
    project: "",
    out: "",
    jsonOnly: false,
    upload: false,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--json") {
      args.jsonOnly = true;
    } else if (arg === "--upload") {
      args.upload = true;
    } else if (arg === "--out" || arg === "-o") {
      const val = argv[++i];
      if (!val) throw new Error(`${arg} requires a file path.`);
      args.out = val;
    } else if (arg.startsWith("--out=")) {
      args.out = arg.slice("--out=".length);
    } else if (arg === "--dataset") {
      const val = argv[++i];
      if (!val) throw new Error("--dataset requires a file path.");
      args.dataset = val;
    } else if (arg.startsWith("--dataset=")) {
      args.dataset = arg.slice("--dataset=".length);
    } else if (arg === "--experiment") {
      const val = argv[++i];
      if (!val) throw new Error("--experiment requires a name.");
      args.experiment = val;
    } else if (arg.startsWith("--experiment=")) {
      args.experiment = arg.slice("--experiment=".length);
    } else if (arg === "--model") {
      const val = argv[++i];
      if (!val) throw new Error("--model requires a value.");
      args.model = val;
    } else if (arg.startsWith("--model=")) {
      args.model = arg.slice("--model=".length);
    } else if (arg === "--project") {
      const val = argv[++i];
      if (!val) throw new Error("--project requires a value.");
      args.project = val;
    } else if (arg.startsWith("--project=")) {
      args.project = arg.slice("--project=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      args.targets.push(arg);
    }
  }
  return args;
}

async function expandHtmlTargets(targetPath) {
  const abs = resolve(targetPath);
  const info = await stat(abs);
  if (info.isFile()) {
    return extname(abs).toLowerCase() === ".html" ? [abs] : [];
  }
  const entries = await readdir(abs, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "_archive" || entry.name === "previews" || entry.name === "node_modules" || entry.name.startsWith(".")) {
      continue;
    }
    const child = join(abs, entry.name);
    if (entry.isDirectory()) {
      files.push(...await expandHtmlTargets(child));
    } else if (extname(entry.name).toLowerCase() === ".html") {
      files.push(resolve(child));
    }
  }
  return files;
}

export function classifyStaticRule(errorMsg) {
  const msg = String(errorMsg || "");
  if (/JS syntax error/i.test(msg)) return "js_syntax_error";
  if (/data-lang-zh and data-lang-en/i.test(msg)) return "bilingual_attr_mismatch";
  if (/missing bilingual data-title/i.test(msg)) return "missing_bilingual_title";
  if (/deprecated bilingual class/i.test(msg)) return "deprecated_bilingual_class";
  if (/inline style attribute/i.test(msg)) return "inline_style";
  if (/remote runtime asset/i.test(msg)) return "remote_runtime_asset";
  if (/missing local asset/i.test(msg)) return "missing_local_asset";
  if (/container-query vector scaling/i.test(msg)) return "missing_vector_scaling";
  if (/legacy bitmap stage scaling/i.test(msg) || /stage\.style\.transform/i.test(msg) || /slide transform: scale/i.test(msg)) return "bitmap_stage_scaling";
  if (/backdrop-filter/i.test(msg)) return "backdrop_filter_disallowed";
  if (/titleRise/i.test(msg)) return "deprecated_title_rise";
  if (/!important/i.test(msg)) return "important_override";
  if (/SVG <title>/i.test(msg)) return "svg_title_disallowed";
  if (/stroke-dasharray/i.test(msg)) return "invalid_stroke_dasharray";
  if (/\.hl-mark/i.test(msg)) return "hl_mark_limit_exceeded";
  if (/duplicate id:/i.test(msg)) return "duplicate_id";
  if (/data-iw/i.test(msg)) return "interactive_widget_contract";
  if (/linked_components/i.test(msg)) return "insufficient_linked_components";
  if (/absolute local path/i.test(msg)) return "absolute_local_path";
  if (/CRLF line endings/i.test(msg)) return "crlf_line_endings";
  if (/html lang is missing/i.test(msg)) return "missing_html_lang";
  if (/UTF-8 charset is missing/i.test(msg)) return "missing_utf8_charset";
  if (/template variable marker|block marker|body marker|slot marker|deck block template/i.test(msg)) return "unrendered_template_marker";
  if (/workflow version must be/i.test(msg)) return "workflow_version_mismatch";
  if (/nested section/i.test(msg)) return "nested_section";
  return `other:${msg}`;
}

function parseNoteMetric(notes, regex) {
  if (typeof notes !== "string") return null;
  const m = notes.match(regex);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

async function readVerifyReportFile(candidate) {
  if (!candidate || !existsSync(candidate)) return null;
  try {
    const raw = (await readFile(candidate, "utf8")).replace(/^\uFEFF/, "");
    const data = JSON.parse(raw);
    const repairRounds =
      typeof data.repair_rounds === "number" ? data.repair_rounds
        : typeof data.rounds === "number" ? data.rounds
          : parseNoteMetric(data.notes, /repair_rounds\s*[:=]\s*(\d+(?:\.\d+)?)/i);
    const durationMs =
      typeof data.duration_ms === "number" ? data.duration_ms
        : typeof data.duration_s === "number" ? data.duration_s * 1000
          : typeof data.duration_sec === "number" ? data.duration_sec * 1000
            : parseNoteMetric(data.notes, /duration_ms\s*[:=]\s*(\d+(?:\.\d+)?)/i);
    return {
      path: relative(process.cwd(), candidate).replaceAll("\\", "/"),
      passed: data.passed === true,
      console_errors: typeof data.console_errors === "number" ? data.console_errors : null,
      repair_rounds: repairRounds,
      duration_ms: durationMs
    };
  } catch {
    return null;
  }
}

async function readSiblingVerifyReport(htmlPath) {
  const dir = dirname(htmlPath);
  const stem = basename(htmlPath, extname(htmlPath));
  const candidates = [
    join(dir, `${stem}.verify-report.json`),
    join(dir, `verify-report-${stem}.json`),
    join(dir, "verify-report.json")
  ];
  for (const candidate of candidates) {
    const report = await readVerifyReportFile(candidate);
    if (report) return report;
  }
  return null;
}

async function readCstHashes() {
  const hashFile = async relPath => {
    const full = join(REPO_ROOT, relPath);
    if (!existsSync(full)) return "";
    return createHash("sha256").update(await readFile(full)).digest("hex");
  };
  return {
    content: await hashFile("cst/CONTENT.md"),
    spec: await hashFile("cst/SPEC.md"),
    template: await hashFile("cst/TEMPLATE.html")
  };
}

export async function evaluateFiles(htmlFiles) {
  const uniqueFiles = [...new Set(htmlFiles.map(f => resolve(f)))].sort();
  const fileResults = [];
  const failureBreakdown = {};
  let passedCount = 0;
  let verifyReportsFound = 0;
  let verifyReportsPassed = 0;
  const repairRoundsList = [];
  const durationMsList = [];

  for (const file of uniqueFiles) {
    const res = await checkHtmlFile(file);
    if (res.passed) {
      passedCount++;
    } else {
      for (const err of res.errors || []) {
        const rule = classifyStaticRule(err);
        failureBreakdown[rule] = (failureBreakdown[rule] || 0) + 1;
      }
    }

    const verifyReport = await readSiblingVerifyReport(file);
    if (verifyReport) {
      verifyReportsFound++;
      if (verifyReport.passed) verifyReportsPassed++;
      if (verifyReport.repair_rounds !== null) repairRoundsList.push(verifyReport.repair_rounds);
      if (verifyReport.duration_ms !== null) durationMsList.push(verifyReport.duration_ms);
    }

    const rulesFailed = [...new Set((res.errors || []).map(classifyStaticRule))];
    const feedbackScores = [
      {
        name: "static_gate_pass",
        value: res.passed ? 1 : 0,
        reason: res.passed ? "Passed all static redlines" : `Failed rules: ${rulesFailed.join(", ")}`
      }
    ];
    if (verifyReport) {
      feedbackScores.push({
        name: "browser_verify_pass",
        value: verifyReport.passed ? 1 : 0,
        reason: verifyReport.passed ? "Browser verification passed" : "Browser verification failed"
      });
    }

    fileResults.push({
      file: res.relativePath,
      passed: res.passed,
      slides: res.slides ?? 0,
      interactive_slides: res.interactiveSlides ?? 0,
      error_count: (res.errors || []).length,
      rules_failed: rulesFailed,
      errors: res.errors || [],
      warnings: res.warnings || [],
      verify_report: verifyReport,
      feedback_scores: feedbackScores
    });
  }

  const total = uniqueFiles.length;
  const failedCount = total - passedCount;
  const passRate = total > 0 ? Number((passedCount / total).toFixed(4)) : 0;
  const avg = arr => (arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null);

  return {
    schema: "courseware/eval-metrics/v1",
    generated_at: new Date().toISOString(),
    summary: {
      total_files: total,
      passed_files: passedCount,
      failed_files: failedCount,
      pass_rate: passRate,
      pass_rate_percent: `${(passRate * 100).toFixed(1)}%`,
      verify_reports_found: verifyReportsFound,
      verify_reports_passed: verifyReportsPassed,
      avg_repair_rounds: avg(repairRoundsList),
      avg_duration_ms: avg(durationMsList)
    },
    failure_breakdown: Object.fromEntries(
      Object.entries(failureBreakdown).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    ),
    files: fileResults
  };
}

export async function evaluateDataset(datasetPath, options = {}) {
  const absDatasetPath = resolve(datasetPath);
  const raw = (await readFile(absDatasetPath, "utf8")).replace(/^\uFEFF/, "");
  const dataset = JSON.parse(raw);
  if (dataset.schema !== "opik/dataset/v1" || !Array.isArray(dataset.items) || dataset.items.length === 0) {
    throw new Error(`Invalid Opik dataset: ${datasetPath}`);
  }

  const pkg = JSON.parse(await readFile(join(REPO_ROOT, "package.json"), "utf8"));
  const cstHashes = await readCstHashes();
  const cfg = getOpikConfig({ projectName: options.project || undefined });
  const experimentId = generateUuidV7();
  const experimentName = options.experiment || `${dataset.name}-v${pkg.version}-${new Date().toISOString().slice(0, 10)}`;

  const itemResults = [];
  let matchedItems = 0;
  const scoreAccumulator = {};

  for (const item of dataset.items) {
    const htmlAbs = resolve(REPO_ROOT, item.input.html_path);
    const res = await checkHtmlFile(htmlAbs);
    const rulesFailed = [...new Set((res.errors || []).map(classifyStaticRule))];
    const verifyReport = item.input.verify_report_path
      ? await readVerifyReportFile(resolve(REPO_ROOT, item.input.verify_report_path))
      : await readSiblingVerifyReport(htmlAbs);

    const expected = item.expected_output || {};
    const mismatches = [];

    if (typeof expected.static_passed === "boolean" && res.passed !== expected.static_passed) {
      mismatches.push(`expected static_passed=${expected.static_passed}, got ${res.passed}`);
    }
    if (typeof expected.min_slides === "number" && (res.slides ?? 0) < expected.min_slides) {
      mismatches.push(`expected min_slides>=${expected.min_slides}, got ${res.slides ?? 0}`);
    }
    if (typeof expected.min_interactive_slides === "number" && (res.interactiveSlides ?? 0) < expected.min_interactive_slides) {
      mismatches.push(`expected min_interactive_slides>=${expected.min_interactive_slides}, got ${res.interactiveSlides ?? 0}`);
    }
    if (typeof expected.browser_passed === "boolean") {
      const actualBrowser = verifyReport ? verifyReport.passed : false;
      if (actualBrowser !== expected.browser_passed) {
        mismatches.push(`expected browser_passed=${expected.browser_passed}, got ${actualBrowser}`);
      }
    }

    let expectedRulesRecall = 1;
    if (Array.isArray(expected.expected_rules_failed) && expected.expected_rules_failed.length > 0) {
      const hit = expected.expected_rules_failed.filter(rule => rulesFailed.includes(rule));
      expectedRulesRecall = Number((hit.length / expected.expected_rules_failed.length).toFixed(4));
      const missing = expected.expected_rules_failed.filter(rule => !rulesFailed.includes(rule));
      if (missing.length > 0) {
        mismatches.push(`missing expected failed rules: ${missing.join(", ")}`);
      }
    }

    const passedAssertion = mismatches.length === 0;
    if (passedAssertion) matchedItems++;

    const traceId = generateUuidV7();
    const feedbackScores = [
      {
        name: "expected_outcome_match",
        value: passedAssertion ? 1 : 0,
        reason: passedAssertion ? "All dataset expectations matched" : mismatches.join("; "),
        trace_id: traceId
      },
      {
        name: "static_gate_pass",
        value: res.passed ? 1 : 0,
        reason: res.passed ? "All static gates passed" : `Failed rules: ${rulesFailed.join(", ")}`,
        trace_id: traceId
      }
    ];
    if (Array.isArray(expected.expected_rules_failed) && expected.expected_rules_failed.length > 0) {
      feedbackScores.push({
        name: "expected_rules_recall",
        value: expectedRulesRecall,
        reason: `Matched ${Math.round(expectedRulesRecall * expected.expected_rules_failed.length)}/${expected.expected_rules_failed.length} expected negative rules`,
        trace_id: traceId
      });
    }
    if (verifyReport || typeof expected.browser_passed === "boolean") {
      feedbackScores.push({
        name: "browser_verify_pass",
        value: verifyReport?.passed ? 1 : 0,
        reason: verifyReport?.passed ? "Browser verification passed" : "Browser verification missing or failed",
        trace_id: traceId
      });
    }

    for (const s of feedbackScores) {
      scoreAccumulator[s.name] = scoreAccumulator[s.name] || [];
      scoreAccumulator[s.name].push(s.value);
    }

    itemResults.push({
      dataset_item_id: item.id,
      trace_id: traceId,
      evaluated_at: new Date().toISOString(),
      passed: passedAssertion,
      mismatches,
      input: item.input,
      expected_output: expected,
      actual_output: {
        static_passed: res.passed,
        slides: res.slides ?? 0,
        interactive_slides: res.interactiveSlides ?? 0,
        error_count: (res.errors || []).length,
        rules_failed: rulesFailed,
        browser_passed: verifyReport ? verifyReport.passed : null
      },
      feedback_scores: feedbackScores
    });
  }

  const total = itemResults.length;
  const passRate = total > 0 ? Number((matchedItems / total).toFixed(4)) : 0;
  const aggregateScores = Object.fromEntries(
    Object.entries(scoreAccumulator).map(([name, vals]) => [
      name,
      Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(4))
    ])
  );

  return {
    schema: "opik/experiment/v1",
    generated_at: new Date().toISOString(),
    project_name: cfg.projectName,
    experiment_id: experimentId,
    experiment_name: experimentName,
    dataset: {
      name: dataset.name,
      version: dataset.version,
      description: dataset.description || "",
      path: relative(process.cwd(), absDatasetPath).replaceAll("\\", "/")
    },
    experiment_config: {
      workflow_version: pkg.version,
      node_version: process.version,
      model: options.model || "deterministic-static-checker",
      cst_hashes: cstHashes
    },
    passed: matchedItems === total,
    summary: {
      total_items: total,
      passed_items: matchedItems,
      failed_items: total - matchedItems,
      pass_rate: passRate,
      pass_rate_percent: `${(passRate * 100).toFixed(1)}%`,
      feedback_scores_avg: aggregateScores
    },
    items: itemResults
  };
}

function printSummaryTable(report) {
  const s = report.summary;
  const lines = [
    "=== Courseware Evaluation Metrics ===",
    `Total HTML files : ${s.total_files}`,
    `Static pass rate : ${s.passed_files}/${s.total_files} (${s.pass_rate_percent})`,
    `Verify reports   : ${s.verify_reports_found} found (${s.verify_reports_passed} passed)`,
    `Avg repair rounds: ${s.avg_repair_rounds === null ? "N/A" : s.avg_repair_rounds}`,
    `Avg duration (ms): ${s.avg_duration_ms === null ? "N/A" : s.avg_duration_ms}`
  ];

  const rules = Object.entries(report.failure_breakdown);
  if (rules.length > 0) {
    lines.push("", "Failure Breakdown by Gate/Rule:");
    for (const [rule, count] of rules) {
      lines.push(`  - ${rule.padEnd(30)} ${count}`);
    }
  } else {
    lines.push("Failure breakdown: none");
  }

  if (report.files.length > 0) {
    lines.push("", "Files:");
    for (const f of report.files) {
      const status = f.passed ? "PASS" : "FAIL";
      const extra = f.rules_failed.length ? ` [${f.rules_failed.join(", ")}]` : "";
      lines.push(`  ${status}  ${f.file} (slides=${f.slides}, interactive=${f.interactive_slides})${extra}`);
    }
  }
  console.log(lines.join("\n"));
}

function printExperimentTable(report) {
  const s = report.summary;
  const lines = [
    "=== Opik Experiment Evaluation ===",
    `Experiment       : ${report.experiment_name} (${report.experiment_id})`,
    `Dataset          : ${report.dataset.name}@${report.dataset.version} (${s.total_items} items)`,
    `Assertion pass   : ${s.passed_items}/${s.total_items} (${s.pass_rate_percent})`,
    `Avg scores       : ${JSON.stringify(s.feedback_scores_avg)}`,
    "",
    "Items:"
  ];
  for (const item of report.items) {
    const status = item.passed ? "PASS" : "FAIL";
    const detail = item.mismatches.length ? ` [${item.mismatches.join("; ")}]` : "";
    lines.push(`  ${status}  ${item.dataset_item_id} (trace=${item.trace_id})${detail}`);
  }
  console.log(lines.join("\n"));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.dataset && args.targets.length === 0)) {
    console.error(
      "Usage:\n" +
      "  node scripts/eval-metrics.mjs <html-or-dir> [...] [--out report.json] [--json]\n" +
      "  node scripts/eval-metrics.mjs --dataset <dataset.json> [--experiment <name>] [--model <name>] [--project <name>] [--out report.json] [--upload] [--json]"
    );
    process.exitCode = args.help ? 0 : 1;
    return;
  }

  let report;
  if (args.dataset) {
    report = await evaluateDataset(args.dataset, {
      experiment: args.experiment,
      model: args.model,
      project: args.project
    });
    if (args.upload) {
      report.opik_sync = await syncExperimentToOpik(report, { projectName: args.project || undefined });
    }
    if (!report.passed) process.exitCode = 1;
  } else {
    const htmlFiles = [];
    for (const target of args.targets) {
      htmlFiles.push(...await expandHtmlTargets(target));
    }
    report = await evaluateFiles(htmlFiles);
  }

  const jsonText = `${JSON.stringify(report, null, 2)}\n`;
  if (args.out) {
    const outPath = resolve(args.out);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, jsonText, "utf8");
  }

  if (args.jsonOnly) {
    process.stdout.write(jsonText);
  } else {
    if (args.dataset) printExperimentTable(report);
    else printSummaryTable(report);
    if (args.out) {
      console.log(`\nJSON report written to: ${relative(process.cwd(), resolve(args.out)).replaceAll("\\", "/")}`);
    } else {
      console.log("\nJSON Report:");
      process.stdout.write(jsonText);
    }
  }
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isEntry) {
  main().catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
