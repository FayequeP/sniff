import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { renderFixPrompt } from "../src/prompt.js";
import { rememberSourceTitles } from "../src/source-titles.js";
import { buildVerdict, type Verdict } from "../src/verdict.js";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { createRepo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));

it.skipIf(process.platform === "win32")(
  "keeps mutmut runtime output out of human formats and masks JSON diagnostics",
  () => {
    const repo = createRepo();
    const fakeBin = mkdtempSync(join(tmpdir(), "sniff-privacy-"));
    try {
      const realPython = execFileSync("which", ["python3"], { encoding: "utf8" }).trim();
      const fakePython = join(fakeBin, "python3");
      writeFileSync(
        fakePython,
        `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const code = args[1] || '';
if (args[0] === '-I' && code.endsWith('sniff_pyscan.py')) {
  process.exit(spawnSync(${JSON.stringify(realPython)}, args, { stdio: 'inherit' }).status ?? 1);
}
const stage = args[0] === '-I' ? args[2]
  : code.includes('m.version') ? 'version'
  : code.includes('walk_mutatable_files') ? 'source'
  : 'run';
if (stage === 'version') console.log('3.8.1');
else if (stage === 'scan') console.log(JSON.stringify({ functions: [{ file: 'src/a.py', class: null, name: 'f', lines: [1] }], skipped: [] }));
else if (stage === 'source') console.log(JSON.stringify(['src/a.py']));
else if (stage === 'map') console.log(JSON.stringify({ meta_files: 0, matched: 0, mutants: [] }));
else { console.log('runtime-sentinel-71c2'); console.log('password=example-secret-value'); process.exitCode = 1; }
`,
      );
      chmodSync(fakePython, 0o755);
      repo.write("src/a.py", "def f(): return 1\n");
      const base = repo.commit("base");
      repo.write("src/a.py", "def f(): return 2\n");
      const run = (format: string) =>
        spawnSync(process.execPath, [bin, "check", "--base", base, "--format", format], {
          cwd: repo.dir,
          encoding: "utf8",
          env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ""}` },
        });
      for (const format of ["text", "markdown", "prompt"]) {
        const result = run(format);
        expect(result.status, result.stderr).toBe(2);
        expect(result.stdout).not.toContain("runtime-sentinel-71c2");
        expect(result.stdout).not.toContain("example-secret-value");
        expect(result.stdout).toContain("Inspect the local engine logs");
      }
      const result = run("json");
      expect(result.status, result.stderr).toBe(2);
      const verdict = JSON.parse(result.stdout);
      expect(verdict.error.message).toContain("runtime-sentinel-71c2");
      expect(verdict.error.message).toContain("password=[redacted]");
      expect(verdict.error.message).not.toContain("example-secret-value");
    } finally {
      repo.cleanup();
      rmSync(fakeBin, { recursive: true, force: true });
    }
  },
  30_000,
);

it("shows only test titles verified in tracked source", () => {
  const repo = createRepo();
  try {
    repo.write("src/a.ts", "export const a = 1;\n");
    repo.write("src/a.test.ts", 'it("literal test", () => {});\n');
    const base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
    repo.write(
      "src/a.test.ts",
      'it("literal test", () => {});\nit("uncommitted title", () => {});\n',
    );
    repo.write("src/untracked.test.ts", 'it("untracked title", () => {});\n');
    installFakeStryker(repo.dir);
    const report = JSON.parse(
      cannedReport(
        "src/a.ts",
        "export const a = 2;\n",
        ["0", "1", "2", "3"].map((id) => ({
          mutatorName: "NumberLiteral",
          replacement: id,
          status: "Survived",
          location: { start: { line: 1, column: 18 }, end: { line: 1, column: 19 } },
          coveredBy: [id],
          testsCompleted: 1,
        })),
      ),
    );
    report.testFiles = {
      "src/a.test.ts": {
        tests: [
          { id: "0", name: "literal test" },
          { id: "1", name: "$DYNAMIC_TITLE" },
          { id: "3", name: "uncommitted title" },
        ],
      },
      "src/untracked.test.ts": { tests: [{ id: "2", name: "untracked title" }] },
    };
    repo.write("canned.json", JSON.stringify(report));
    writeFileSync(
      join(repo.dir, "node_modules/@stryker-mutator/core/bin/stryker.mjs"),
      `import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const config = (await import(pathToFileURL(process.argv[3]).href)).default;
const report = fs.readFileSync('canned.json', 'utf8').replace('$DYNAMIC_TITLE', process.env.SNIFF_RUNTIME_TITLE);
fs.writeFileSync(config.jsonReporter.fileName, report);
`,
    );
    const runtimeTitle = "unclassified-environment-value-71c2";
    const run = (format: string) =>
      spawnSync(process.execPath, [bin, "check", "--base", base, "--format", format], {
        cwd: repo.dir,
        encoding: "utf8",
        env: { ...process.env, SNIFF_RUNTIME_TITLE: runtimeTitle },
      });
    for (const format of ["text", "markdown", "prompt"]) {
      const result = run(format);
      expect(result.status, result.stderr).toBe(1);
      expect(result.stdout).toContain("src/a.test.ts:1 — literal test");
      expect(result.stdout).toContain("src/a.ts:1 (dynamic test name)");
      expect(result.stdout).not.toContain(runtimeTitle);
      expect(result.stdout).not.toContain("untracked title");
      expect(result.stdout).not.toContain("uncommitted title");
    }
    const json = run("json");
    expect(json.status, json.stderr).toBe(1);
    const verdict = JSON.parse(json.stdout) as Verdict;
    expect(JSON.stringify(verdict)).toContain(runtimeTitle);
    expect(JSON.stringify(verdict)).toContain("untracked title");
    expect(JSON.stringify(verdict)).toContain("uncommitted title");
    expect(renderFixPrompt(verdict)).not.toContain("literal test");
    expect(renderFixPrompt(verdict)).toContain("(dynamic test name)");

    const finding = {
      rule: "test_skipped" as const,
      severity: "error" as const,
      file: "src/a.test.ts",
      line: 1,
      test: "literal test",
      detail: "The test was skipped.",
    };
    const findings = buildVerdict({
      base,
      head: "HEAD",
      durationMs: 1,
      weakening: [
        finding,
        { ...finding, file: "src/untracked.test.ts" },
        { ...finding, test: runtimeTitle },
      ],
    });
    rememberSourceTitles(findings, repo.dir, repo.dir, base);
    const output = renderFixPrompt(findings);
    expect(output).toContain("src/a.test.ts:1 — literal test");
    expect(output).toContain("src/a.test.ts:1 (dynamic test name)");
    expect(output).toContain("src/untracked.test.ts:1 (dynamic test name)");
    expect(output).not.toContain(runtimeTitle);
  } finally {
    repo.cleanup();
  }
}, 30_000);
