import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { renderFixPrompt } from "../src/prompt.js";
import { redactEnvironment } from "../src/redact.js";
import { renderMarkdown, renderText } from "../src/render.js";
import { rememberSourceTitles } from "../src/source-titles.js";
import { buildVerdict, type Verdict } from "../src/verdict.js";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { createRepo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));

it("removes unlabelled environment values from local diagnostics", () => {
  const previousValue = process.env.SNIFF_TEST_SYNTHETIC_VALUE;
  const previousToken = process.env.SNIFF_TEST_TOKEN;
  process.env.SNIFF_TEST_SYNTHETIC_VALUE = "synthetic_unlabelled_env_8f54c70e";
  process.env.SNIFF_TEST_TOKEN = "q!";
  try {
    const output = redactEnvironment(
      "failure: synthetic_unlabelled_env_8f54c70e and q!; retry the test",
    );
    expect(output).not.toContain("synthetic_unlabelled_env_8f54c70e");
    expect(output).not.toContain("q!");
    expect(output).toContain("[redacted]");
    expect(output).toContain("retry the test");
  } finally {
    if (previousValue === undefined) delete process.env.SNIFF_TEST_SYNTHETIC_VALUE;
    else process.env.SNIFF_TEST_SYNTHETIC_VALUE = previousValue;
    if (previousToken === undefined) delete process.env.SNIFF_TEST_TOKEN;
    else process.env.SNIFF_TEST_TOKEN = previousToken;
  }
});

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
        expect(result.stderr).toContain("runtime-sentinel-71c2");
        expect(result.stderr).toContain("password=[redacted]");
        expect(result.stderr).not.toContain("example-secret-value");
      }
      const result = run("json");
      expect(result.status, result.stderr).toBe(2);
      const verdict = JSON.parse(result.stdout);
      expect(verdict.error.message).toBe("Inspect the local engine logs, then rerun Sniff.");
      expect(result.stdout).not.toContain("runtime-sentinel-71c2");
      expect(result.stdout).not.toContain("example-secret-value");
      expect(result.stderr).toContain("runtime-sentinel-71c2");
      expect(result.stderr).toContain("password=[redacted]");
      expect(result.stderr).not.toContain("example-secret-value");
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
    repo.write(".gitignore", "node_modules/\n");
    repo.write(
      "package.json",
      JSON.stringify({ private: true, type: "module", devDependencies: { vitest: "*" } }),
    );
    repo.write("vitest.config.mjs", "export default { test: { globals: true } };\n");
    repo.write("src/a.ts", "export const a = 1;\n");
    const tracked = [
      'it("literal test", () => {});',
      'it("multiline duplicate", () => {});',
      'describe("nested", () => {',
      "it(",
      '  "multiline duplicate",',
      "  () => {}",
      ");",
      "});",
      "",
    ].join("\n");
    repo.write("src/a.test.ts", tracked);
    const base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
    repo.write("src/a.test.ts", `${tracked}it("uncommitted title", () => {});\n`);
    repo.write("src/untracked.test.ts", 'it("untracked title", () => {});\n');
    installFakeStryker(repo.dir, "@stryker-mutator/vitest-runner");
    const require = createRequire(import.meta.url);
    symlinkSync(
      process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json")),
      join(repo.dir, "node_modules/vitest"),
      "dir",
    );
    const report = JSON.parse(
      cannedReport(
        "src/a.ts",
        "export const a = 2;\n",
        ["0", "1", "2", "3", "4"].map((id) => ({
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
          { id: "4", name: "multiline duplicate" },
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
      expect(result.stdout).toContain("src/a.ts (dynamic test name)");
      expect(result.stdout).toContain("src/a.test.ts (dynamic test name)");
      expect(result.stdout).not.toContain("src/a.test.ts:2 — multiline duplicate");
      expect(result.stdout).not.toContain(runtimeTitle);
      expect(result.stdout).not.toContain("untracked title");
      expect(result.stdout).not.toContain("uncommitted title");
    }
    const json = run("json");
    expect(json.status, json.stderr).toBe(1);
    const verdict = JSON.parse(json.stdout) as Verdict;
    expect(verdict.error).toBeNull();
    expect(verdict.census?.base.state).toBe("ok");
    expect(verdict.census?.head.state).toBe("ok");
    expect(JSON.stringify(verdict)).toContain(runtimeTitle);
    expect(JSON.stringify(verdict)).toContain("untracked title");
    expect(JSON.stringify(verdict)).toContain("uncommitted title");
    expect(JSON.stringify(verdict)).toContain("multiline duplicate");
    expect(verdict.mutants.flatMap((mutant) => mutant.tests)).toEqual(
      expect.arrayContaining([
        `src/a.test.ts › ${runtimeTitle}`,
        "src/untracked.test.ts › untracked title",
        "src/a.test.ts › uncommitted title",
        "src/a.test.ts › multiline duplicate",
      ]),
    );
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
    expect(output).toContain("src/a.test.ts (dynamic test name)");
    expect(output).toContain("src/untracked.test.ts (dynamic test name)");
    expect(output).not.toContain(runtimeTitle);
  } finally {
    repo.cleanup();
  }
}, 120_000);

it("does not guess locations for duplicate test titles", () => {
  const repo = createRepo();
  try {
    repo.write(
      "tests/invoice.test.js",
      [
        'describe("cash", () => {',
        '  it("rounds price", () => {});',
        "});",
        'describe("card", () => {',
        '  it("rounds price", () => {});',
        '  it("unique card", () => {});',
        '  it("same-line", () => {}); it("same-line", () => {});',
        '  it("prefix > suffix", () => {});',
        '  it("suffix", () => {});',
        "});",
      ].join("\n"),
    );
    repo.write(
      "tests/price.py",
      [
        "class TestCash:",
        "    def test_round(self):",
        "        pass",
        "class TestCard:",
        "    def test_round(self):",
        "        pass",
        "    def test_unique(self):",
        "        pass",
      ].join("\n"),
    );
    const head = repo.commit("tracked tests");
    const mutant = {
      file: "src/price.js",
      line: 1,
      endLine: 1,
      status: "survived" as const,
      mutator: "NumberLiteral",
      original: "1",
      replacement: "0",
      tests: [
        "tests/invoice.test.js › card > rounds price",
        "tests/invoice.test.js › unique card",
        "tests/invoice.test.js › card > unique card",
        "tests/invoice.test.js › card > same-line",
        "tests/invoice.test.js › card > prefix > suffix",
      ],
    };
    const finding = {
      rule: "test_skipped" as const,
      severity: "error" as const,
      file: "tests/price.py",
      line: 5,
      test: "tests/price.py::TestCard::test_round",
      detail: "The test was skipped.",
    };
    const verdict = buildVerdict({
      base: head,
      head,
      durationMs: 1,
      mutants: [mutant],
      weakening: [finding, { ...finding, line: 7, test: "tests/price.py::TestCard::test_unique" }],
    });
    rememberSourceTitles(verdict, repo.dir, repo.dir, head);
    for (const render of [renderFixPrompt, renderText, renderMarkdown]) {
      const output = render(verdict).replaceAll("\\_", "_");
      expect(output).toContain("tests/invoice.test.js (dynamic test name)");
      expect(output).toContain("tests/price.py (dynamic test name)");
      expect(output).not.toContain("tests/invoice.test.js:2 — rounds price");
      expect(output).not.toContain("tests/invoice.test.js:7 — same-line");
      expect(output).not.toContain("tests/invoice.test.js:9 — suffix");
      expect(output.match(/tests\/invoice\.test\.js \(dynamic test name\)/g)).toHaveLength(
        render === renderMarkdown ? 8 : 4,
      );
      expect(output).not.toContain("Test: tests/price.py:2 — test_round");
      expect(output).toContain("tests/invoice.test.js:6 — unique card");
      expect(output).toContain("tests/price.py:7 — test_unique");
    }
  } finally {
    repo.cleanup();
  }
});

it("does not infer unique locations from incomplete literal scans", () => {
  const repo = createRepo();
  try {
    repo.write(
      "tests/multiline.js",
      [
        'test("rounds price", () => {});',
        "test(",
        '  "rounds price",',
        "  () => {}",
        ");",
        'test("unique title", () => {});',
        'test("aliased title", () => {});',
        'check("aliased title", () => {});',
        "test(",
        '  "unique multiline",',
        "  () => {}",
        ");",
        'test("suite > nested", () => {});',
        "test(",
        '  "nested",',
        "  () => {}",
        ");",
      ].join("\n"),
    );
    repo.write(
      "tests/escaped.js",
      'test("escaped title", () => {});\ntest("escaped\\x20title", () => {});\n',
    );
    repo.write(
      "tests/dynamic.js",
      'test("dynamic collision", () => {});\ntest(process.env.TEST_NAME, () => {});\n',
    );
    repo.write(
      "tests/inline.js",
      `test("real title", () => console.log('test("decoy title", () => {})'));\n`,
    );
    repo.write(
      "tests/aliased-dynamic.js",
      'const spec = test;\ntest("possible collision", () => {});\nspec(process.env.TEST_NAME, () => {});\n',
    );
    repo.write("tests/normalized.py", "def test_K():\n    pass\ndef test_K():\n    pass\n");
    const head = repo.commit("test declarations");
    const verdict = buildVerdict({
      base: head,
      head,
      durationMs: 1,
      mutants: [
        "tests/multiline.js › rounds price",
        "tests/multiline.js › unique title",
        "tests/multiline.js › aliased title",
        "tests/multiline.js › unique multiline",
        "tests/multiline.js › suite > nested",
        "tests/escaped.js › escaped title",
        "tests/dynamic.js › dynamic collision",
        "tests/inline.js › decoy title",
        "tests/aliased-dynamic.js › possible collision",
        "tests/normalized.py::test_K",
      ].map((test) => ({
        file: "src/price.js",
        line: 1,
        endLine: 1,
        status: "survived" as const,
        mutator: "NumberLiteral",
        original: "1",
        replacement: "0",
        tests: [test],
      })),
    });
    rememberSourceTitles(verdict, repo.dir, repo.dir, head);
    for (const render of [renderFixPrompt, renderText, renderMarkdown]) {
      const output = render(verdict);
      expect(output).toContain("tests/multiline.js:6 — unique title");
      expect(output).not.toContain("tests/multiline.js:1 — rounds price");
      expect(output).not.toContain("tests/multiline.js:7 — aliased title");
      expect(output).not.toContain("tests/multiline.js:9 — unique multiline");
      expect(output).not.toContain("tests/multiline.js:13 — suite > nested");
      expect(output).not.toContain("tests/escaped.js:1 — escaped title");
      expect(output).not.toContain("tests/dynamic.js:1 — dynamic collision");
      expect(output).not.toContain("tests/inline.js:1 — decoy title");
      expect(output).not.toContain("tests/aliased-dynamic.js:2 — possible collision");
      expect(output).not.toContain("tests/normalized.py:1 — test_K");
      for (const file of [
        "multiline.js",
        "escaped.js",
        "dynamic.js",
        "inline.js",
        "aliased-dynamic.js",
        "normalized.py",
      ]) {
        expect(output).toContain(`tests/${file} (dynamic test name)`);
      }
    }
  } finally {
    repo.cleanup();
  }
});

it("does not treat commented or quoted examples as test declarations", () => {
  const repo = createRepo();
  try {
    repo.write(
      "tests/commented.js",
      '// it("comment-only", () => {});\nit(process.env.TEST_NAME, () => {});\n',
    );
    repo.write("tests/block.js", '/*\nit("block-only", () => {});\n*/\n');
    repo.write("tests/template.js", 'const example = `\nit("template-only", () => {});\n`;\n');
    repo.write("tests/docs.py", '"""\ndef test_in_docs():\n    pass\n"""\n');
    const head = repo.commit("examples");
    const verdict = buildVerdict({
      base: head,
      head,
      durationMs: 1,
      mutants: [
        {
          file: "src/price.js",
          line: 1,
          endLine: 1,
          status: "survived",
          mutator: "NumberLiteral",
          original: "1",
          replacement: "0",
          tests: [
            "tests/commented.js › comment-only",
            "tests/block.js › block-only",
            "tests/template.js › template-only",
          ],
        },
      ],
      weakening: [
        {
          rule: "test_skipped",
          severity: "error",
          file: "tests/docs.py",
          line: 2,
          test: "tests/docs.py::test_in_docs",
          detail: "The test was skipped.",
        },
      ],
    });
    rememberSourceTitles(verdict, repo.dir, repo.dir, head);
    const output = renderFixPrompt(verdict);
    expect(output).toContain("tests/commented.js (dynamic test name)");
    expect(output).toContain("tests/block.js (dynamic test name)");
    expect(output).toContain("tests/template.js (dynamic test name)");
    expect(output).toContain("tests/docs.py (dynamic test name)");
    expect(output).not.toContain("tests/commented.js:1 — comment-only");
    expect(output).not.toContain("tests/block.js:2 — block-only");
    expect(output).not.toContain("tests/template.js:2 — template-only");
    expect(output).not.toContain("tests/docs.py:2 — test_in_docs");
  } finally {
    repo.cleanup();
  }
});

it("does not attribute redacted or truncated names to a different literal", () => {
  const repo = createRepo();
  try {
    const prefix = "tests/long.js › ";
    const titlePrefix = "a".repeat(2_000 - Array.from(prefix).length - "…[truncated]".length);
    repo.write("tests/masked.js", 'it("password=[redacted]", () => {});\n');
    repo.write("tests/long.js", `it("${titlePrefix}…[truncated]", () => {});\n`);
    repo.write("tests/password='[redacted]'.py", "def test_existing():\n    pass\n");
    const head = repo.commit("collision titles");
    const verdict = buildVerdict({
      base: head,
      head,
      durationMs: 1,
      mutants: [
        {
          file: "src/price.js",
          line: 1,
          endLine: 1,
          status: "survived",
          mutator: "NumberLiteral",
          original: "1",
          replacement: "0",
          tests: [
            "tests/masked.js › password=example-secret-value",
            `${prefix}${titlePrefix}${"a".repeat(30)}`,
          ],
        },
      ],
      weakening: [
        {
          rule: "test_skipped",
          severity: "error",
          file: "tests/masked.js",
          line: 1,
          test: "tests/masked.js › password=example-secret-value",
          detail: "The test was skipped.",
        },
        {
          rule: "test_skipped",
          severity: "error",
          file: "tests/password='example-secret-value'.py",
          line: 1,
          test: "test_existing",
          detail: "The test was skipped.",
        },
      ],
    });
    rememberSourceTitles(verdict, repo.dir, repo.dir, head);
    for (const render of [renderFixPrompt, renderText, renderMarkdown]) {
      const output = render(verdict);
      expect(output).toContain("src/price.js (dynamic test name)");
      expect(output).not.toContain("tests/masked.js:1 — password=");
      expect(output).not.toContain("tests/long.js:1 —");
      expect(output).not.toContain("Test: tests/masked.js:1 —");
      expect(output).not.toContain("— test_existing");
      expect(output).not.toContain("example-secret-value");
    }
  } finally {
    repo.cleanup();
  }
});

it("keeps Python parse diagnostics in JSON and out of human CLI output", () => {
  const repo = createRepo();
  try {
    repo.write("tests/test_price.py", "def test_price():\n    assert True\n");
    const base = repo.commit("valid test");
    repo.write("tests/test_price.py", "def test_price(:\n    assert True\n");
    const run = (format: string) =>
      spawnSync(
        process.execPath,
        [bin, "check", "--base", base, "--no-mutation", "--format", format],
        { cwd: repo.dir, encoding: "utf8" },
      );
    const json = run("json");
    expect(json.status, json.stderr).toBe(2);
    const verdict = JSON.parse(json.stdout) as Verdict;
    expect(verdict.error?.code).toBe("census_unverified");
    expect(verdict.census?.base.state).toBe("ok");
    expect(verdict.census?.head.state).toBe("unverified");
    const finding = verdict.weakening.find((item) => item.rule === "test_parse_failed");
    expect(finding?.detail).toContain("SyntaxError");
    expect(finding?.detail).toContain("parsed with Python");
    for (const format of ["text", "markdown", "prompt"]) {
      const result = run(format);
      expect(result.status, result.stderr).toBe(2);
      const output = result.stdout.replaceAll("\\_", "_");
      expect(output).toContain("census_unverified");
      expect(output).toContain("test_parse_failed");
      expect(output).toContain("tests/test_price.py:1");
      expect(output).toContain("Test source could not be parsed or verified");
      expect(output).not.toContain("SyntaxError");
      expect(output).not.toContain("parsed with Python");
    }
  } finally {
    repo.cleanup();
  }
}, 120_000);

it.skipIf(process.platform === "win32")(
  "masks and bounds scanner details in actual JSON CLI output",
  () => {
    const repo = createRepo();
    const fakeBin = mkdtempSync(join(tmpdir(), "sniff-scanner-privacy-"));
    try {
      const realPython = execFileSync("which", ["python3"], { encoding: "utf8" }).trim();
      const fakePython = join(fakeBin, "python3");
      writeFileSync(
        fakePython,
        `#!${process.execPath}
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] !== '-I' || !args[1]?.endsWith('sniff_pyscan.py')) {
  process.exit(spawnSync(${JSON.stringify(realPython)}, args, { stdio: 'inherit' }).status ?? 1);
}
const input = fs.readFileSync(0, 'utf8');
const request = JSON.parse(input);
if (request.configs) {
  const result = spawnSync(${JSON.stringify(realPython)}, args, { input, encoding: 'utf8' });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status ?? 1;
} else {
  const error = 'SyntaxError: password=example-secret-value ' + '🐕'.repeat(2100);
  console.log(JSON.stringify({ files: request.files.map(({ key }) => ({ key, error })) }));
}
`,
      );
      chmodSync(fakePython, 0o755);
      repo.write("tests/test_price.py", "def test_price():\n    assert True\n");
      const base = repo.commit("base");
      repo.write("tests/test_price.py", "def test_price():\n    assert 1 == 1\n");
      const run = (format: string) =>
        spawnSync(
          process.execPath,
          [bin, "check", "--base", base, "--no-mutation", "--format", format],
          {
            cwd: repo.dir,
            encoding: "utf8",
            env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ""}` },
          },
        );
      const json = run("json");
      expect(json.status, json.stderr).toBe(0);
      const verdict = JSON.parse(json.stdout) as Verdict;
      expect(verdict.error).toBeNull();
      expect(verdict.census?.base.state).toBe("ok");
      expect(verdict.census?.head.state).toBe("ok");
      const detail = verdict.weakening.find((item) => item.rule === "test_parse_failed")?.detail;
      expect(detail).toContain("SyntaxError: password=[redacted]");
      expect(detail).not.toContain("example-secret-value");
      expect(Array.from(detail ?? "")).toHaveLength(2_000);
      expect(detail).toMatch(/…\[truncated\]$/);
      for (const format of ["text", "markdown", "prompt"]) {
        const result = run(format);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("Test source could not be parsed or verified");
        expect(result.stdout).not.toContain("example-secret-value");
        expect(result.stdout).not.toContain("SyntaxError");
      }
    } finally {
      repo.cleanup();
      rmSync(fakeBin, { recursive: true, force: true });
    }
  },
  120_000,
);
