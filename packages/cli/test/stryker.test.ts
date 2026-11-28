import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChangedFile } from "../src/diff.js";
import { runStryker } from "../src/engines/stryker.js";
import { cannedReport, installFakeStryker, writeFile } from "./helpers/fake-stryker.js";

const SOURCE =
  "export function f(a: number) {\n  return a > 1;\n}\nexport const xs = [\n  1,\n];\n";

let dir: string;
const write = (path: string, content: string) => writeFile(dir, path, content);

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

const canned = (mutants: unknown[], at = "") =>
  write(join(at, "canned.json"), cannedReport("src/f.ts", SOURCE, mutants));

const changed: ChangedFile[] = [{ path: "src/f.ts", status: "M", ranges: [{ start: 2, end: 2 }] }];
const run = (files = changed, cwd = dir) => runStryker({ root: dir, cwd, files });
const config = (at = "") =>
  JSON.parse(readFileSync(join(dir, at, "config.dump.json"), "utf8")) as Record<string, unknown>;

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
      skipped: [],
      error: null,
    });
  });

  it("lists a selected file Stryker reported nothing for in skipped instead of passing it silently", () => {
    installFakeStryker(dir);
    write("stryker.config.json", JSON.stringify({ ignorePatterns: ["src/ignored.ts"] }));
    canned([mutant("Killed", 2)]);
    const result = run([
      ...changed,
      {
        path: "src/ignored.ts",
        status: "A",
        ranges: [
          { start: 1, end: 2 },
          { start: 5, end: 5 },
        ],
      },
    ]);
    expect(result).toMatchObject({ error: null, counts: { killed: 1 } });
    expect(result.skipped).toEqual([
      { file: "src/ignored.ts", lines: [1, 2, 5], reason: "stryker_no_mutants" },
    ]);
  });

  it("reports engine_missing with the npm install command for core and the detected runner", () => {
    expect(run().error).toEqual({
      code: "engine_missing",
      message:
        "StrykerJS is not installed in this project; install it with: npm install --save-dev @stryker-mutator/core @stryker-mutator/vitest-runner. The Vitest runner must be version 10.1.0 or newer and match @stryker-mutator/core.",
    });
  });

  it("uses the lockfile's package manager and leaves the runner to an existing config", () => {
    write("pnpm-lock.yaml", "");
    write("stryker.config.mjs", "export default {};");
    expect(run().error?.message).toMatch(/install it with: pnpm add -D @stryker-mutator\/core$/);
  });

  it("selects whole changed files as literal paths and detects the runner", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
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
      { path: "src/a,b.ts", status: "A", ranges: [{ start: 1, end: 3 }] },
      { path: "src/routes/[id]/{x}(y)*?.ts", status: "A", ranges: [{ start: 1, end: 1 }] },
    ];
    expect(run(files)).toMatchObject({ version: "10.1.1", error: null });
    expect(config()).toMatchObject({
      mutate: ["src/f.ts", "src/a,b.ts", "src/routes/[[]id]/[{]x}[(]y)[*][?].ts"],
      reporters: ["json", "clear-text"],
      incremental: false,
      testRunner: "vitest",
      vitest: { pool: "forks", related: false },
      thresholds: { high: 80, low: 60, break: null },
    });
  });

  it.each(["10.1.0", "10.1.0+build.5", "10.1.1-beta.1", "10.2.0-rc.1", "11.0.0"])(
    "accepts Vitest runner %s with an auto-detected runner",
    (version) => {
      installFakeStryker(dir, "@stryker-mutator/vitest-runner");
      write(
        "node_modules/@stryker-mutator/vitest-runner/package.json",
        JSON.stringify({ name: "@stryker-mutator/vitest-runner", version }),
      );
      canned([]);
      expect(run().error).toBeNull();
      expect(config()).toMatchObject({ testRunner: "vitest", vitest: { pool: "forks" } });
    },
  );

  it.each(["9.99.0", "10.0.99", "10.1.0-rc.1", "10.01.0", "10.1.0-beta.01", "garbage"])(
    "fails closed for Vitest runner version %s even with an explicit pool",
    (version) => {
      installFakeStryker(dir, "@stryker-mutator/vitest-runner");
      write(
        "node_modules/@stryker-mutator/vitest-runner/package.json",
        JSON.stringify({ name: "@stryker-mutator/vitest-runner", version }),
      );
      write(
        "stryker.config.json",
        JSON.stringify({ testRunner: "vitest", vitest: { pool: "threads" } }),
      );
      canned([]);
      expect(run().error).toMatchObject({
        code: "engine_failed",
        message: expect.stringMatching(/10\.1\.0 or newer.*@stryker-mutator\/vitest-runner@latest/),
      });
      expect(existsSync(join(dir, "config.dump.json"))).toBe(false);
    },
  );

  it.each(["10.0.0", undefined, "not-a-version"])(
    "fails closed for auto-detected Vitest with runner version %s",
    (version) => {
      installFakeStryker(dir, "@stryker-mutator/vitest-runner");
      write(
        "node_modules/@stryker-mutator/vitest-runner/package.json",
        JSON.stringify({ name: "@stryker-mutator/vitest-runner", version }),
      );
      canned([]);
      expect(run().error).toMatchObject({
        code: "engine_failed",
        message: expect.stringContaining("10.1.0 or newer"),
      });
      expect(existsSync(join(dir, "config.dump.json"))).toBe(false);
    },
  );

  it("gives upgrade guidance when an auto-detected Vitest runner is missing", () => {
    installFakeStryker(dir);
    expect(run().error).toMatchObject({
      code: "engine_missing",
      message: expect.stringContaining("Vitest runner must be version 10.1.0 or newer"),
    });
  });

  it.each([
    ["missing", undefined],
    ["invalid JSON", "{"],
    ["missing version", JSON.stringify({ name: "@stryker-mutator/vitest-runner" })],
    ["non-string version", JSON.stringify({ name: "@stryker-mutator/vitest-runner", version: 10 })],
    ["wrong package", JSON.stringify({ name: "other", version: "10.1.1" })],
  ])("fails closed with %s Vitest package metadata", (_label, metadata) => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    const path = "node_modules/@stryker-mutator/vitest-runner/package.json";
    if (metadata === undefined) rmSync(join(dir, path));
    else write(path, metadata);
    write("stryker.config.mjs", 'export default { testRunner: "vitest" };');
    canned([]);
    expect(run().error).toMatchObject({
      code: "engine_failed",
      message: expect.stringContaining("missing, unidentifiable, or older than 10.1.0"),
    });
    expect(existsSync(join(dir, "config.dump.json"))).toBe(false);
  });

  it.each(["threads", "forks", "vmThreads", "vmForks"])(
    "preserves explicit Stryker Vitest pool %s from a JavaScript config",
    (pool) => {
      installFakeStryker(dir, "@stryker-mutator/vitest-runner");
      write(
        "stryker.config.mjs",
        `export default { testRunner: "VITEST", vitest: { pool: ${JSON.stringify(pool)}, related: true, dir: "specs" } };`,
      );
      canned([]);
      expect(run().error).toBeNull();
      expect(config()).toMatchObject({
        testRunner: "VITEST",
        vitest: { pool, related: false, dir: "specs" },
      });
    },
  );

  it("uses forks when the JavaScript config leaves the pool undefined", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    write(
      "stryker.config.mjs",
      'export default { testRunner: "vitest", vitest: { pool: undefined } };',
    );
    canned([]);
    expect(run().error).toBeNull();
    expect(config()).toMatchObject({ vitest: { pool: "forks", related: false } });
  });

  it.each(["jest", "mocha", "command"])(
    "does not inspect broken Vitest metadata when the config selects %s",
    (runner) => {
      installFakeStryker(dir, "@stryker-mutator/vitest-runner");
      write("node_modules/@stryker-mutator/vitest-runner/package.json", "{");
      write("stryker.config.json", JSON.stringify({ testRunner: runner }));
      canned([]);
      expect(run().error).toBeNull();
      expect(config()).toMatchObject({ testRunner: runner });
      expect(config()).not.toHaveProperty("vitest");
    },
  );

  it.each(["jest", "mocha"])("does not check Vitest metadata for auto-detected %s", (runner) => {
    installFakeStryker(dir, `@stryker-mutator/${runner}-runner`, "@stryker-mutator/vitest-runner");
    write("package.json", JSON.stringify({ devDependencies: { [runner]: "1.0.0" } }));
    write("node_modules/@stryker-mutator/vitest-runner/package.json", "{");
    canned([]);
    expect(run().error).toBeNull();
    expect(config()).toMatchObject({ testRunner: runner });
    expect(config()).not.toHaveProperty("vitest");
  });

  it("uses the selected package's runner metadata rather than the repository root's", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    write(
      "node_modules/@stryker-mutator/vitest-runner/package.json",
      JSON.stringify({ name: "@stryker-mutator/vitest-runner", version: "10.0.0" }),
    );
    installFakeStryker(join(dir, "pkg"), "@stryker-mutator/vitest-runner");
    write("pkg/package.json", JSON.stringify({ devDependencies: { vitest: "5.1.2" } }));
    canned([], "pkg");
    expect(
      run([{ path: "pkg/src/f.ts", status: "M", ranges: [{ start: 2, end: 2 }] }], join(dir, "pkg"))
        .error,
    ).toBeNull();
    expect(config("pkg")).toMatchObject({ vitest: { pool: "forks" } });
  });

  it("rejects an old package-local runner even if the repository root has a newer one", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    installFakeStryker(join(dir, "pkg"), "@stryker-mutator/vitest-runner");
    write("pkg/package.json", JSON.stringify({ devDependencies: { vitest: "5.1.2" } }));
    write(
      "pkg/node_modules/@stryker-mutator/vitest-runner/package.json",
      JSON.stringify({ name: "@stryker-mutator/vitest-runner", version: "10.0.0" }),
    );
    canned([], "pkg");
    expect(
      run([{ path: "pkg/src/f.ts", status: "M", ranges: [{ start: 2, end: 2 }] }], join(dir, "pkg"))
        .error,
    ).toMatchObject({ code: "engine_failed", message: expect.stringContaining("10.1.0") });
  });

  it("wraps a JSON config, forcing a fresh run and a private report without touching the user's", () => {
    installFakeStryker(dir);
    write(
      "stryker.config.json",
      JSON.stringify({
        testRunner: "jest",
        incremental: true,
        jsonReporter: { fileName: "custom/report.json" },
        thresholds: { high: 90, low: 70, break: 95 },
      }),
    );
    write("reports/mutation/mutation.json", "user's report");
    canned([]);
    expect(run().error).toBeNull();
    const effective = config();
    expect(effective).toMatchObject({
      testRunner: "jest",
      incremental: false,
      thresholds: { high: 90, low: 70, break: null },
    });
    const reportFile = (effective.jsonReporter as { fileName: string }).fileName;
    expect(reportFile.startsWith(dir)).toBe(false);
    expect(existsSync(reportFile)).toBe(false);
    expect(readFileSync(join(dir, "reports/mutation/mutation.json"), "utf8")).toBe("user's report");
    expect(existsSync(join(dir, "custom"))).toBe(false);
  });

  it("runs the whole suite so a change with no mutants is not a runner failure", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    write("canned.json", JSON.stringify({ schemaVersion: "2", files: {} }));
    expect(run()).toMatchObject({
      error: null,
      skipped: [{ file: "src/f.ts", lines: [2], reason: "stryker_no_mutants" }],
    });
    expect(config()).toMatchObject({ vitest: { related: false } });
    write(
      "stryker.config.json",
      JSON.stringify({ testRunner: "jest", jest: { projectType: "custom" } }),
    );
    run();
    expect(config()).toMatchObject({
      jest: { projectType: "custom", enableFindRelatedTests: false },
    });
    expect(config()).not.toHaveProperty("vitest");
  });

  it("wraps a JavaScript config", () => {
    installFakeStryker(dir);
    write("stryker.config.mjs", 'export default { testRunner: "mocha", incremental: true };');
    canned([]);
    run();
    expect(config()).toMatchObject({ testRunner: "mocha", incremental: false });
  });

  it("keeps only mutants that start on changed lines and maps every status", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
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

  it("keeps a multi-line mutant that starts on a changed line and ends outside it", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    const array = {
      id: "a",
      mutatorName: "ArrayDeclaration",
      replacement: "[]",
      status: "Survived",
      coveredBy: ["0"],
      testsCompleted: 1,
      location: { start: { line: 4, column: 19 }, end: { line: 6, column: 2 } },
    };
    canned([
      array,
      {
        ...array,
        id: "b",
        location: { start: { line: 3, column: 1 }, end: { line: 4, column: 2 } },
      },
    ]);
    const result = run([{ path: "src/f.ts", status: "M", ranges: [{ start: 4, end: 4 }] }]);
    expect(result.mutants).toEqual([
      expect.objectContaining({ line: 4, endLine: 6, original: "[\n  1,\n]" }),
    ]);
  });

  it("runs in a subdirectory and reports paths relative to the repository root", () => {
    write("pkg/package.json", "{}");
    write("pkg/stryker.config.json", "{}");
    installFakeStryker(join(dir, "pkg"));
    canned([mutant("Survived", 2, { coveredBy: [] })], "pkg");
    const files: ChangedFile[] = [
      { path: "pkg/src/f.ts", status: "M", ranges: [{ start: 2, end: 2 }] },
      { path: "other/x.ts", status: "M", ranges: [{ start: 1, end: 1 }] },
    ];
    const result = run(files, join(dir, "pkg"));
    expect(config("pkg").mutate).toEqual(["src/f.ts"]);
    expect(result.mutants.map((m) => m.file)).toEqual(["pkg/src/f.ts"]);
  });

  it("fails with engine_failed when Stryker exits non-zero, even with a report", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    canned([mutant("Killed", 2)]);
    write("exit-code", "1");
    expect(run().error).toEqual({
      code: "engine_failed",
      message: "Stryker 10.1.1 failed (exit code 1); see its output above.",
    });
  });

  it("adds upgrade guidance when a custom Vitest plugin may resolve elsewhere", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    write(
      "stryker.config.json",
      JSON.stringify({ testRunner: "vitest", plugins: ["./other-runner.js"] }),
    );
    canned([mutant("Killed", 2)]);
    write("exit-code", "1");
    expect(run().error).toMatchObject({
      code: "engine_failed",
      message: expect.stringContaining(
        "If Stryker loads a different Vitest runner via plugins, ensure it is @stryker-mutator/vitest-runner 10.1.0 or newer",
      ),
    });
  });

  it("fails with engine_failed when Stryker writes no report", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    expect(run().error?.code).toBe("engine_failed");
  });

  it("turns a truncated report into engine_failed", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    write("canned.json", '{"files": {');
    expect(run().error).toMatchObject({
      code: "engine_failed",
      message: expect.stringContaining("Cannot read the Stryker report"),
    });
  });

  it("fails with engine_failed on a report it does not recognize", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    canned([mutant("Pending", 2)]);
    expect(run().error?.code).toBe("engine_failed");
  });

  it("does not trust survivors whose covering tests never ran", () => {
    installFakeStryker(dir, "@stryker-mutator/vitest-runner");
    canned([mutant("Survived", 2, { coveredBy: ["0"], testsCompleted: 0 })]);
    expect(run().error).toMatchObject({
      code: "engine_failed",
      message: expect.stringContaining("covered by tests but ran none"),
    });
  });
});
