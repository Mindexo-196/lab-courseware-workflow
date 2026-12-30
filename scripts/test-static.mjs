// Minimal regression test suite for scripts/check-static.mjs (Node.js 20+ built-ins only)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptsDir, "..");
const checkerPath = join(scriptsDir, "check-static.mjs");
const validFixture = join(repoRoot, "tests/fixtures/valid-minimal.html");
const invalidFixture = join(repoRoot, "tests/fixtures/invalid-minimal.html");

function runChecker(targetPath) {
  const res = spawnSync(process.execPath, [checkerPath, targetPath, "--json"], {
    cwd: repoRoot,
    encoding: "utf8"
  });
  if (res.error) throw res.error;
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`Failed to parse check-static.mjs JSON output for ${targetPath}: ${err.message}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
  }
  return { status: res.status, parsed };
}

// 1. Valid minimal fixture must exit 0 and pass all static gates
const validRun = runChecker(validFixture);
assert.equal(validRun.status, 0, `Expected exit code 0 for valid fixture, got ${validRun.status}`);
assert.equal(validRun.parsed.passed, true, `Expected valid fixture to pass, errors: ${JSON.stringify(validRun.parsed.files?.[0]?.errors)}`);
assert.equal(validRun.parsed.files.length, 1);
assert.deepEqual(validRun.parsed.files[0].errors, []);

// 2. Invalid minimal fixture must exit non-zero and flag JS syntax + missing data-lang-en
const invalidRun = runChecker(invalidFixture);
assert.notEqual(invalidRun.status, 0, "Expected non-zero exit code for invalid fixture");
assert.equal(invalidRun.parsed.passed, false, "Expected invalid fixture to fail");
assert.equal(invalidRun.parsed.files.length, 1);

const errors = invalidRun.parsed.files[0].errors || [];
assert.ok(
  errors.some(e => /JS syntax error/i.test(e)),
  `Expected JS syntax error in static report, got: ${JSON.stringify(errors)}`
);
assert.ok(
  errors.some(e => /data-lang-zh and data-lang-en/i.test(e)),
  `Expected missing data-lang-en pairing error in static report, got: ${JSON.stringify(errors)}`
);

console.log(JSON.stringify({
  passed: true,
  tests: [
    { name: "valid-minimal.html passes static gates", status: validRun.status, errors: validRun.parsed.files[0].errors.length },
    { name: "invalid-minimal.html fails expected static gates", status: invalidRun.status, errors }
  ]
}, null, 2));
