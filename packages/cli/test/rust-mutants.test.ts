import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import {
  CARGO_MUTANTS_INSTALL,
  inDiff,
  parseOutcomes,
  runCargoMutants,
} from "../src/languages/rust/mutate.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const mutantsAvailable =
  spawnSync("cargo", ["mutants", "--version"], { encoding: "utf8" }).status === 0;
const nextestAvailable =
  spawnSync("cargo", ["nextest", "--version"], { encoding: "utf8" }).status === 0;
const required = process.env.SNIFF_REQUIRE_CARGO_MUTANTS === "1";
if (required && !(mutantsAvailable && nextestAvailable))
  throw new Error(
    "SNIFF_REQUIRE_CARGO_MUTANTS is set but cargo-mutants or cargo-nextest is unavailable",
  );

let directory: string | undefined;
afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = undefined;
});

const mutant = (name: string, line: number, replacement = "0") => ({
  name,
  package: "demo",
  file: "src/lib.rs",
  function: { function_name: "double", return_type: "-> i32", span: null },
  span: { start: { line, column: 5 }, end: { line, column: 10 } },
  replacement,
  genre: "FnValue",
});
const outcomes = (...entries: unknown[]) =>
  JSON.stringify({
    outcomes: [
      {
        scenario: "Baseline",
        summary: "Success",
        log_path: "log/baseline.log",
        diff_path: null,
        phase_results: [],
      },
      ...entries,
    ],
    total_mutants: entries.length,
    cargo_mutants_version: "27.1.0",
  });

describe("cargo-mutants outcomes", () => {
  it("maps each summary to Sniff counts and survivors", () => {
    directory = mkdtempSync(join(tmpdir(), "sniff-mutants-"));
    mkdirSync(join(directory, "crate", "src"), { recursive: true });
    writeFileSync(
      join(directory, "crate", "src", "lib.rs"),
      "pub fn double(x: i32) -> i32 {\n    x * 2\n}\n",
    );
    const project = join(directory, "crate");
    const result = parseOutcomes(
      outcomes(
        { scenario: { Mutant: mutant("caught", 2) }, summary: "CaughtMutant" },
        { scenario: { Mutant: mutant("timeout", 2) }, summary: "Timeout" },
        { scenario: { Mutant: mutant("unviable", 2) }, summary: "Unviable" },
        { scenario: { Mutant: mutant("missed", 2, "1") }, summary: "MissedMutant" },
      ),
      project,
      directory,
    );
    expect(result.error).toBeNull();
    expect(result.version).toBe("27.1.0");
    expect(result.counts).toEqual({ killed: 2, survived: 1, noCoverage: 0, excluded: 1 });
    expect(result.mutants).toEqual([
      {
        file: "crate/src/lib.rs",
        line: 2,
        endLine: 2,
        status: "survived",
        mutator: "FnValue",
        original: "x * 2",
        replacement: "1",
        tests: [],
      },
    ]);
  });

  it("fails the engine on a failing baseline, an unclassified outcome or an unknown format", () => {
    const failedBaseline = JSON.stringify({
      outcomes: [{ scenario: "Baseline", summary: "Failure" }],
      cargo_mutants_version: "27.1.0",
    });
    expect(parseOutcomes(failedBaseline, "/p", "/p").error?.message).toMatch(
      /unmutated Rust tests failed/,
    );
    expect(
      parseOutcomes(
        outcomes({ scenario: { Mutant: mutant("odd", 2) }, summary: "Failure" }),
        "/p",
        "/p",
      ).error?.code,
    ).toBe("engine_failed");
    expect(parseOutcomes('{"outcomes": 3}', "/p", "/p").error?.message).toMatch(
      /unexpected format/,
    );
  });

  it("writes an additions-only diff of the changed ranges relative to the project", () => {
    directory = mkdtempSync(join(tmpdir(), "sniff-mutants-"));
    mkdirSync(join(directory, "crate", "src"), { recursive: true });
    writeFileSync(join(directory, "crate", "src", "lib.rs"), "a\nb\nc\nd\n");
    expect(
      inDiff(join(directory, "crate"), directory, [
        { path: "crate/src/lib.rs", status: "M", ranges: [{ start: 2, end: 3 }] },
        { path: "crate/src/gone.rs", status: "D", ranges: [] },
      ]),
    ).toBe("--- a/src/lib.rs\n+++ b/src/lib.rs\n@@ -1,0 +2,2 @@\n+b\n+c\n");
  });

  it.skipIf(process.platform === "win32")(
    "reports a missing or unsupported cargo-mutants as engine_missing",
    () => {
      directory = mkdtempSync(join(tmpdir(), "sniff-fake-cargo-"));
      const cargo = join(directory, "cargo");
      const fake = (version: string) => {
        writeFileSync(
          cargo,
          `#!/bin/sh\n${version ? `echo "cargo-mutants ${version}"` : "exit 101"}\n`,
        );
        chmodSync(cargo, 0o755);
      };
      const path = process.env.PATH;
      process.env.PATH = `${directory}${delimiter}${path}`;
      try {
        fake("26.2.0");
        const old = runCargoMutants({ root: directory, cwd: directory, files: [] });
        expect(old.error).toEqual({
          code: "engine_missing",
          message: `cargo-mutants 26.2.0 is not supported; run: ${CARGO_MUTANTS_INSTALL}`,
        });
        fake("");
        expect(runCargoMutants({ root: directory, cwd: directory, files: [] }).error?.code).toBe(
          "engine_missing",
        );
      } finally {
        process.env.PATH = path;
      }
    },
  );
});

describe.skipIf(!(mutantsAvailable && nextestAvailable) && !required)(
  "cargo-mutants through sniff check",
  { timeout: 900_000 },
  () => {
    let repo: Repo;
    afterEach(() => repo?.cleanup());

    it("counts a killed and a missed mutant in changed code", () => {
      repo = createRepo();
      repo.write(".gitignore", "target/\nmutants.out*/\n");
      repo.write(
        "Cargo.toml",
        '[package]\nname = "sniff_mutants"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n',
      );
      repo.write(
        "Cargo.lock",
        '# This file is automatically @generated by Cargo.\n# It is not intended for manual editing.\nversion = 4\n\n[[package]]\nname = "sniff_mutants"\nversion = "0.1.0"\n',
      );
      repo.write("src/lib.rs", "pub fn placeholder() {}\n");
      repo.write("tests/api.rs", "#[test]\nfn builds() {\n    sniff_mutants::placeholder();\n}\n");
      const base = repo.commit("base");
      repo.write(
        "src/lib.rs",
        "pub fn placeholder() {}\n\npub fn add(a: i32, b: i32) -> i32 {\n    a + b\n}\n\npub fn double(x: i32) -> i32 {\n    x * 2\n}\n",
      );
      repo.write(
        "tests/api.rs",
        "#[test]\nfn builds() {\n    sniff_mutants::placeholder();\n}\n\n#[test]\nfn adds() {\n    assert_eq!(sniff_mutants::add(1, 2), 3);\n}\n",
      );
      const head = repo.commit("head");
      const verdict = runCheck({ cwd: repo.dir, base, head, calibrate: false });
      expect(verdict.error).toBeNull();
      expect(verdict.tool.engines["cargo-mutants"]).toMatch(/^27\./);
      expect(verdict.score.killed).toBeGreaterThan(0);
      expect(verdict.score.survived).toBeGreaterThan(0);
      expect(verdict.mutants.every((item) => item.file === "src/lib.rs" && item.line >= 7)).toBe(
        true,
      );
    });
  },
);
