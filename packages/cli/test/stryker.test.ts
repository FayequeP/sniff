import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChangedFile } from "../src/diff.js";
import { REPORT_PATH, runStryker } from "../src/engines/stryker.js";

const FAKE_BIN = `const fs = require("node:fs");
fs.writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));
if (fs.existsSync("canned.json")) {
  fs.mkdirSync("reports/mutation", { recursive: true });
  fs.copyFileSync("canned.json", "${REPORT_PATH}");
}
process.exitCode = fs.existsSync("exit-code") ? Number(fs.readFileSync("exit-code", "utf8")) : 0;
`;

const SOURCE = "export function f(a: number) {\n  return a > 1;\n}\nexport const g = 1;\n";

let dir: string;

function write(path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function installFake(pkg: string, at = ""): void {
  write(
    join(at, "node_modules", pkg, "package.json"),
    JSON.stringify({ name: pkg, version: "10.1.1", bin: { stryker: "bin/stryker.cjs" } }),
  );
  write(join(at, "node_modules", pkg, "bin/stryker.cjs"), FAKE_BIN);
}

function mutant(status: string, line: number, extra: Record<string, unknown> = {}) {
  return {
    id: `${line}-${status}`,
    mutatorName: "EqualityOperator",
    replacement: "a >= 1",
    status,
    location: { start: { line, column: 10 }, end: { line, column: 15 } },
    ...extra,
  };
}

function canned(mutants: unknown[], at = "", file = "src/f.ts"): void {
  write(
    join(at, "canned.json"),
    JSON.stringify({
      schemaVersion: "2",
      files: { [file]: { language: "typescript", source: SOURCE, mutants } },
      testFiles: { "src/f.test.ts": { tests: [{ id: "0", name: "f > compares" }] } },
    }),
  );
}

const changed: ChangedFile[] = [{ path: "src/f.ts", status: "M", ranges: [{ start: 2, end: 2 }] }];
const run = (files = changed, cwd = dir) => runStryker({ root: dir, cwd, files });
const argv = (at = "") => JSON.parse(readFileSync(join(dir, at, "argv.json"), "utf8")) as string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sniff-stryker-"));
  write("package.json", JSON.stringify({ devDependencies: { vitest: "5.1.2" } }));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("runStryker", () => {
  it("does nothing when no changed range is under the project", () => {
    expect(run([{ path: "src/f.ts", status: "D", ranges: [] }])).toEqual({
      version: null,
      counts: { killed: 0, survived: 0, noCoverage: 0, excluded: 0 },
      mutants: [],
      error: null,
    });
  });

  it("reports engine_missing with the npm install command for core and the detected runner", () => {
    expect(run().error).toEqual({
      code: "engine_missing",
      message: `StrykerJS is not installed in ${dir}; install it with: npm install --save-dev @stryker-mutator/core @stryker-mutator/vitest-runner`,
    });
  });

  it("uses the lockfile's package manager and leaves the runner to an existing config", () => {
    write("pnpm-lock.yaml", "");
    write("stryker.config.mjs", "export default {};");
    expect(run().error?.message).toMatch(/install it with: pnpm add -D @stryker-mutator\/core$/);
  });

  it("passes one range per hunk, the reporters and the detected runner", () => {
    installFake("@stryker-mutator/core");
    installFake("@stryker-mutator/vitest-runner");
    canned([]);
    const files: ChangedFile[] = [
      {
        path: "src/f.ts",
        status: "M",
        ranges: [
          { start: 2, end: 2 },
          { start: 4, end: 5 },
        ],
      },
      { path: "src/new file.ts", status: "A", ranges: [{ start: 1, end: 3 }] },
    ];
    expect(run(files)).toMatchObject({ version: "10.1.1", error: null });
    expect(argv()).toEqual([
      "run",
      "--mutate",
      "src/f.ts:2-2,src/f.ts:4-5,src/new file.ts:1-3",
      "--reporters",
      "json,clear-text",
      "--testRunner",
      "vitest",
    ]);
  });

  it("omits --testRunner when the project has a stryker config", () => {
    installFake("@stryker-mutator/core");
    write("stryker.config.json", "{}");
    canned([]);
    run();
    expect(argv()).not.toContain("--testRunner");
  });

  it("keeps only mutants that start on changed lines and maps every status", () => {
    installFake("@stryker-mutator/core");
    installFake("@stryker-mutator/vitest-runner");
    canned([
      mutant("Survived", 2, { coveredBy: ["0"], testsCompleted: 1 }),
      mutant("NoCoverage", 2, { coveredBy: [] }),
      mutant("Killed", 2),
      mutant("Timeout", 2),
      mutant("CompileError", 2),
      mutant("RuntimeError", 2),
      mutant("Ignored", 2),
      mutant("Survived", 1, { coveredBy: ["0"], testsCompleted: 1 }),
      mutant("Survived", 4, { coveredBy: ["0"], testsCompleted: 1 }),
    ]);
    const result = run();
    expect(result.error).toBeNull();
    expect(result.counts).toEqual({ killed: 2, survived: 1, noCoverage: 1, excluded: 3 });
    expect(result.mutants).toEqual([
      {
        file: "src/f.ts",
        line: 2,
        endLine: 2,
        status: "survived",
        mutator: "EqualityOperator",
        original: "a > 1",
        replacement: "a >= 1",
        tests: ["src/f.test.ts › f > compares"],
      },
      expect.objectContaining({ line: 2, status: "no_coverage", tests: [] }),
    ]);
  });

  it("runs in a subdirectory and reports paths relative to the repository root", () => {
    write("pkg/package.json", "{}");
    write("pkg/stryker.config.json", "{}");
    installFake("@stryker-mutator/core", "pkg");
    canned([mutant("Survived", 2, { coveredBy: [] })], "pkg");
    const files: ChangedFile[] = [
      { path: "pkg/src/f.ts", status: "M", ranges: [{ start: 2, end: 2 }] },
      { path: "other/x.ts", status: "M", ranges: [{ start: 1, end: 1 }] },
    ];
    const result = run(files, join(dir, "pkg"));
    expect(argv("pkg")).toContain("src/f.ts:2-2");
    expect(result.mutants.map((m) => m.file)).toEqual(["pkg/src/f.ts"]);
  });

  it("trusts a fresh report even when Stryker exits non-zero for its own break threshold", () => {
    installFake("@stryker-mutator/core");
    installFake("@stryker-mutator/vitest-runner");
    canned([mutant("Killed", 2)]);
    write("exit-code", "1");
    expect(run()).toMatchObject({ error: null, counts: { killed: 1 } });
  });

  it("deletes a stale report and fails with engine_failed when Stryker writes none", () => {
    installFake("@stryker-mutator/core");
    installFake("@stryker-mutator/vitest-runner");
    write(REPORT_PATH, "{}");
    write("exit-code", "1");
    expect(run().error).toEqual({
      code: "engine_failed",
      message: `Stryker 10.1.1 wrote no ${REPORT_PATH} (exit code 1); see its output above.`,
    });
    expect(existsSync(join(dir, REPORT_PATH))).toBe(false);
  });

  it("fails with engine_failed on a report it cannot read", () => {
    installFake("@stryker-mutator/core");
    installFake("@stryker-mutator/vitest-runner");
    canned([mutant("Pending", 2)]);
    expect(run().error?.code).toBe("engine_failed");
  });

  it("does not trust survivors whose covering tests never ran", () => {
    installFake("@stryker-mutator/core");
    installFake("@stryker-mutator/vitest-runner");
    canned([mutant("Survived", 2, { coveredBy: ["0"], testsCompleted: 0 })]);
    expect(run().error).toMatchObject({
      code: "engine_failed",
      message: expect.stringContaining("covered by tests but ran none"),
    });
  });
});
