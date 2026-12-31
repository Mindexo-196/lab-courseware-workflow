// 包完整性与版本一致性校验脚本（支持 --write-manifest 自动生成 manifest.json）
import process from "node:process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(skillDir, "manifest.json");
const pkgPath = join(skillDir, "package.json");
const skillMdPath = join(skillDir, "SKILL.md");

const REQUIRED_FILES = [
  "SKILL.md",
  "package.json",
  "cst/CONTENT.md",
  "cst/SPEC.md",
  "cst/TEMPLATE.html",
  "schemas/live.schema.json",
  "schemas/memory.schema.json",
  "schemas/verify-report.schema.json",
  "schemas/review-patch.schema.json",
  "schemas/opik-dataset.schema.json",
  "scripts/cli.mjs",
  "scripts/check-static.mjs",
  "scripts/opik-adapter.mjs",
  "scripts/pptx.mjs",
  "scripts/verify-package.mjs"
];

async function sha256(p) {
  return createHash("sha256").update(await readFile(p)).digest("hex");
}

async function walk(dir, list = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "manifest.json" || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, list);
    else list.push(full);
  }
  return list;
}

async function writeManifest() {
  const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
  const allFiles = (await walk(skillDir)).sort();
  const files = [];
  for (const full of allFiles) {
    files.push({
      path: relative(skillDir, full).replaceAll("\\", "/"),
      sha256: await sha256(full)
    });
  }
  const manifest = {
    schema: "agent-skill-package/v3",
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    skill_file: "SKILL.md",
    requirements: {
      node: pkg.engines?.node || ">=20",
      dependencies: Object.keys(pkg.dependencies || {}),
      browser: "chrome-devtools MCP for mandatory runtime verification"
    },
    files
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ written: true, version: manifest.version, files: files.length }, null, 2));
}

async function verify() {
  const errors = [];
  if (!existsSync(manifestPath)) throw new Error("manifest.json is missing.");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
  const skillMd = await readFile(skillMdPath, "utf8");
  const skillVerMatch = skillMd.match(/version:\s*["']([^"']+)["']/);
  const skillVer = skillVerMatch ? skillVerMatch[1] : "";

  if (manifest.version !== pkg.version) errors.push(`version mismatch: manifest(${manifest.version}) != package.json(${pkg.version})`);
  if (skillVer !== pkg.version) errors.push(`version mismatch: SKILL.md(${skillVer}) != package.json(${pkg.version})`);

  for (const req of REQUIRED_FILES) {
    if (!existsSync(join(skillDir, req))) errors.push(`required file missing: ${req}`);
  }
  for (const file of manifest.files || []) {
    const full = join(skillDir, file.path);
    if (!existsSync(full)) {
      errors.push(`missing file: ${file.path}`);
      continue;
    }
    const actual = await sha256(full);
    if (actual !== file.sha256) errors.push(`checksum mismatch: ${file.path}`);
  }

  console.log(JSON.stringify({
    passed: errors.length === 0,
    name: manifest.name,
    version: manifest.version,
    files: manifest.files?.length || 0,
    errors
  }, null, 2));
  if (errors.length) process.exitCode = 1;
}

const args = process.argv.slice(2);
(args.includes("--write-manifest") ? writeManifest() : verify()).catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
