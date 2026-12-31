// Regression test suite for Opik tracing, usage schema, dataset & experiment compliance (Node.js 20+ built-ins only)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { generateUuidV7, syncToOpik } from "./opik-adapter.mjs";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptsDir, "..");
const cliPath = join(scriptsDir, "cli.mjs");
const evalPath = join(scriptsDir, "eval-metrics.mjs");
const demoContentPath = join(repoRoot, "examples/demo/content_binary-basics.json");
const benchmarkDatasetPath = join(repoRoot, "tests/datasets/static-benchmark.json");
const UUIDV7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function runNode(scriptPath, args, extraEnv = {}) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, OPIK_API_KEY: "", OPIK_URL_OVERRIDE: "", ...extraEnv }
  });
  if (res.error) throw res.error;
  assert.equal(res.status, 0, `Command failed (${scriptPath} ${args.join(" ")}):\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
  return JSON.parse(res.stdout);
}

async function runTests() {
  // 1. UUIDv7 monotonicity & format check
  const id1 = generateUuidV7();
  const id2 = generateUuidV7();
  assert.match(id1, UUIDV7_RE, `Invalid UUIDv7: ${id1}`);
  assert.match(id2, UUIDV7_RE, `Invalid UUIDv7: ${id2}`);
  assert.notEqual(id1, id2, "Consecutive UUIDv7 values must be unique");

  // 2. Full CLI Opik tracing lifecycle in a temporary directory
  const workDir = await mkdtemp(join(tmpdir(), "cw-opik-test-"));
  try {
    const livePath = join(workDir, "live.json");
    const initRes = runNode(cliPath, ["init", "--live", livePath, "--content", demoContentPath, "--task-id", "opik-smoke"]);
    assert.match(initRes.trace_id, UUIDV7_RE);

    const usageRes = runNode(cliPath, [
      "usage", "--live", livePath,
      "--prompt-tokens", "1200",
      "--completion-tokens", "450",
      "--cached-tokens", "300",
      "--model", "gemini-2.5-pro",
      "--provider", "google",
      "--cost-cny", "0.18",
      "--cost-usd", "0.025"
    ]);
    assert.equal(usageRes.usage.prompt_tokens, 1200);
    assert.equal(usageRes.usage.completion_tokens, 450);
    assert.equal(usageRes.usage.total_tokens, 1650);
    assert.equal(usageRes.usage.model, "gemini-2.5-pro");
    assert.equal(usageRes.usage.provider, "google");

    const buildRes = runNode(cliPath, ["build", "--live", livePath]);
    assert.equal(buildRes.passed, true);

    const verifyPath = join(workDir, "verify.json");
    await writeFile(verifyPath, JSON.stringify({
      schema: "workflow/verify-report/v3",
      artifact_sha256: buildRes.artifact_sha256,
      passed: true,
      console_errors: 0,
      checks: {
        cw_init: true,
        stage_bounds: true,
        bilingual_toggle: true,
        interactive_controls: true
      },
      notes: "opik smoke test"
    }, null, 2));
    const verifyRes = runNode(cliPath, ["verify", "--live", livePath, "--input", verifyPath]);
    assert.equal(verifyRes.passed, true);

    const reviewPath = join(workDir, "review.json");
    await writeFile(reviewPath, JSON.stringify({
      schema: "workflow/review-patch/v3",
      artifact_sha256: buildRes.artifact_sha256,
      summary: "All good",
      issues: []
    }, null, 2));
    runNode(cliPath, ["review", "--live", livePath, "--input", reviewPath]);
    runNode(cliPath, ["feedback", "--live", livePath, "--decision", "approve", "--notes", "LGTM"]);

    const publishDir = join(workDir, "published");
    const deliverRes = runNode(cliPath, ["deliver", "--live", livePath, "--publish", publishDir]);
    assert.equal(deliverRes.passed, true);
    assert.ok(deliverRes.delivered.opik_trace_ref, "deliver must auto-export opik-trace_<slug>.json");
    const autoTrace = JSON.parse(await readFile(resolve(repoRoot, deliverRes.delivered.opik_trace_ref), "utf8"));
    assert.equal(autoTrace.schema, "opik/export/v1");
    assert.ok(autoTrace.spans.some(s => s.name === "deliver"), "Auto-exported trace must include deliver span");
    assert.ok(autoTrace.feedback_scores.some(s => s.name === "delivery_complete" && s.value === 1), "Auto-exported trace must include delivery_complete score");

    const exportPath = join(workDir, "opik-trace.json");
    const exportRes = runNode(cliPath, ["opik-export", "--live", livePath, "--output", exportPath, "--upload"]);
    assert.equal(exportRes.passed, true);
    assert.equal(exportRes.sync.uploaded, false);
    assert.equal(exportRes.sync.mode, "offline");

    const exported = JSON.parse(await readFile(exportPath, "utf8"));
    assert.equal(exported.schema, "opik/export/v1");
    assert.match(exported.trace.id, UUIDV7_RE);
    assert.equal(exported.trace.thread_id, "opik-smoke");

    const buildSpan = exported.spans.find(s => s.name === "build");
    const guardrailSpan = exported.spans.find(s => s.name === "static-guardrail");
    const llmSpan = exported.spans.find(s => s.name === "llm-usage");
    assert.ok(buildSpan, "Expected build span");
    assert.ok(guardrailSpan, "Expected static-guardrail span");
    assert.equal(guardrailSpan.parent_span_id, buildSpan.id, "Guardrail span must nest under build span");
    assert.equal(guardrailSpan.type, "guardrail");
    assert.ok(llmSpan, "Expected llm-usage span");
    assert.equal(llmSpan.type, "llm");
    assert.equal(llmSpan.usage.prompt_tokens, 1200);
    assert.equal(llmSpan.usage.completion_tokens, 450);

    const scoreNames = new Set(exported.feedback_scores.map(s => s.name));
    for (const expectedScore of ["static_gate_pass", "browser_verify_pass", "review_blocking_free", "human_approval"]) {
      assert.ok(scoreNames.has(expectedScore), `Missing feedback score: ${expectedScore}`);
    }

    // 3. Offline sync helper check
    const offlineSync = await syncToOpik(exported, { apiKey: "", urlOverride: "" });
    assert.equal(offlineSync.uploaded, false);
    assert.equal(offlineSync.mode, "offline");
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }

  // 4. Opik Dataset & Experiment evaluation test
  const expReport = runNode(evalPath, [
    "--dataset", benchmarkDatasetPath,
    "--experiment", "ci-opik-smoke",
    "--json"
  ]);
  assert.equal(expReport.schema, "opik/experiment/v1");
  assert.equal(expReport.passed, true, `Benchmark experiment failed: ${JSON.stringify(expReport.items)}`);
  assert.match(expReport.experiment_id, UUIDV7_RE);
  assert.equal(expReport.items.length, 6);
  assert.ok(expReport.experiment_config.cst_hashes.content.length === 64);
  for (const item of expReport.items) {
    assert.match(item.trace_id, UUIDV7_RE);
    assert.equal(item.passed, true);
    assert.ok(item.feedback_scores.some(s => s.name === "expected_outcome_match" && s.value === 1));
  }

  console.log(JSON.stringify({
    passed: true,
    tests: [
      "UUIDv7 generation",
      "CLI Opik trace/span/usage/feedback_scores lifecycle & opik-export",
      "Offline sync fallback without OPIK_API_KEY",
      "Opik Dataset & Experiment benchmark evaluation"
    ]
  }, null, 2));
}

runTests().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
