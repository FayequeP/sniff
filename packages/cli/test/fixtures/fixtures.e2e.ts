import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClassifier } from "../../src/classify.js";
import { computeDiff } from "../../src/diff.js";
import { renderFixPrompt } from "../../src/prompt.js";
import { renderMarkdown, renderText } from "../../src/render.js";
import type { Verdict } from "../../src/verdict.js";
import { jsWeakening } from "../../src/weakening/js.js";
import { pythonWeakening } from "../../src/weakening/py.js";
import {
  buildFixtureRepo,
  type FixtureRepo,
  installFixtureDependencies,
  listFixtures,
  ruleSet,
  runSniff,
  type SniffRun,
} from "./harness.js";

const schema = JSON.parse(
  readFileSync(new URL("../../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);
const unobservableFixtures = new Set([
  "weakening-js-unverified",
  "weakening-py-clean-refactor",
  "weakening-py-test-deleted",
  "weakening-py-assertion-loosened",
  "weakening-py-assertions-removed",
  "weakening-py-no-assertions",
  "weakening-py-test-skipped",
]);
const censusExpectations: Record<
  string,
  {
    status: Verdict["status"];
    rules: string[];
    deleted?: string[];
    skipped?: string[];
    focused?: string[];
    assertionDrop?: { test: string; base: number; head: number };
    errorCode?: "census_unverified";
    errorFile?: string;
    headState?: "ok" | "unverified";
  }
> = {
  "py-pytest-strong": { status: "pass", rules: [] },
  "py-pytest-weak": { status: "pass", rules: [] },
  "ts-jest-strong": { status: "pass", rules: [] },
  "ts-out-of-range": { status: "pass", rules: [] },
  "ts-vitest-weak": { status: "pass", rules: [] },
  "weakening-clean-refactor": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["math > adds", "math > multiplies"],
  },
  "weakening-js-assertion-loosened": { status: "fail", rules: [] },
  "weakening-js-assertions-removed": {
    status: "fail",
    rules: [],
    assertionDrop: { test: "math > adds", base: 2, head: 1 },
  },
  "weakening-js-no-assertions": { status: "pass", rules: [] },
  "weakening-js-parse-failed": {
    status: "error",
    rules: ["census_unverified"],
    errorCode: "census_unverified",
    errorFile: "src/parse.test.ts",
    headState: "unverified",
  },
  "weakening-js-test-deleted": {
    status: "fail",
    rules: [],
    deleted: ["math > multiplies"],
  },
  "weakening-js-test-file-deleted": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["math > adds", "math > divides", "math > multiplies"],
  },
  "weakening-js-test-focused": {
    status: "fail",
    rules: ["test_skipped"],
    skipped: ["math > divides", "math > multiplies"],
    focused: ["math > adds"],
  },
  "weakening-js-test-skipped": {
    status: "fail",
    rules: [],
    skipped: ["math > divides"],
  },
  "weakening-js-unverified": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["checks 2"],
  },
  "weakening-py-clean-refactor": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["TestAdd::test_commutative", "test_divide_by_zero"],
  },
  "weakening-py-test-file-deleted": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["test_add_zero"],
  },
  "weakening-py-test-config-changed": {
    status: "error",
    rules: ["census_unverified"],
    errorCode: "census_unverified",
  },
};

describe.each(listFixtures())("%s", (name) => {
  let fixture: FixtureRepo;
  let run: SniffRun | undefined;

  beforeAll(() => {
    fixture = buildFixtureRepo(name);
  });

  afterAll(() => fixture?.repo.cleanup());

  function fixtureRun(): SniffRun {
    if (run) return run;
    const { repo, base } = fixture;
    const lockfile = join(repo.dir, "package-lock.json");
    if (existsSync(lockfile)) {
      installFixtureDependencies(repo.dir, lockfile);
    } else if (existsSync(join(repo.dir, "package.json"))) {
      execFileSync(
        "npm",
        [
          "install",
          "--include=dev",
          "--no-package-lock",
          "--no-audit",
          "--no-fund",
          "--loglevel=error",
        ],
        {
          cwd: repo.dir,
          stdio: "ignore",
        },
      );
    }
    run = runSniff(repo.dir, ["--base", base, "--head", "HEAD", "--no-mutation"]);
    return run;
  }

  it("becomes a temp git repo with a base commit and a head commit", () => {
    const { repo, base, deleted } = fixture;
    expect(repo.git("rev-list", "--count", "HEAD").trim()).toBe("2");
    expect(repo.git("rev-parse", "HEAD~1").trim()).toBe(base);
    expect(repo.git("status", "--porcelain")).toBe("");
    const tracked = repo.git("ls-files").split("\n");
    for (const path of deleted) expect(tracked).not.toContain(path);
  });

  it("runs sniff check end to end and matches the expected weakening rules", {
    timeout: 300_000,
  }, () => {
    const { repo, base, head, expected } = fixture;
    const run = fixtureRun();
    const census = censusExpectations[name];
    const status = census?.status ?? (expected.rules.length === 0 ? "skipped" : expected.status);
    expect(run.exitCode, `${run.stderr}\n${JSON.stringify(run.verdict)}`).toBe(
      status === "error" ? 2 : status === "fail" ? 1 : 0,
    );
    expect(validate(run.verdict), JSON.stringify(validate.errors)).toBe(true);
    const verdict = run.verdict as Verdict;
    expect(verdict).toMatchObject({ base, head, status });
    expect(verdict.error?.code ?? null).toBe(census?.errorCode ?? null);
    expect(ruleSet(verdict.weakening)).toEqual(
      [
        ...new Set([
          ...expected.rules,
          ...(census?.rules ?? []),
          ...(unobservableFixtures.has(name) ? ["assertion_count_unverified"] : []),
        ]),
      ].sort(),
    );
    const countWarnings = verdict.weakening.filter(
      (finding) => finding.rule === "assertion_count_unverified",
    );
    if (unobservableFixtures.has(name)) {
      expect(countWarnings.length).toBeGreaterThan(0);
      expect(new Set(countWarnings.map((warning) => warning.file)).size).toBe(countWarnings.length);
      for (const warning of countWarnings) {
        expect(warning).toMatchObject({
          severity: "warning",
          test: null,
          tests: expect.any(Array),
        });
      }
      if (name.startsWith("weakening-py-")) {
        expect(countWarnings.flatMap((warning) => warning.tests ?? [])).toEqual(
          expect.arrayContaining(["test_divide_by_zero", "DivideCase::test_fraction"]),
        );
      } else {
        expect(countWarnings.flatMap((warning) => warning.tests ?? [])).toContain("checks 2");
      }
    }
    if (census) {
      expect(verdict.census?.base.state).toBe("ok");
      expect(verdict.census?.head.state).toBe(census.headState ?? "ok");
      if (name === "ts-out-of-range") {
        expect(verdict.census?.base.tests).toContainEqual(
          expect.objectContaining({
            name: "classify > splits at 80",
            status: "passed",
            assertions: 2,
          }),
        );
        expect(verdict.census?.head.tests).toContainEqual(
          expect.objectContaining({
            name: "classify > splits at 80",
            status: "passed",
            assertions: 4,
          }),
        );
      }
      if (census.errorCode) {
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "census_unverified",
            severity: "warning",
            file: census.errorFile ?? "pyproject.toml",
          }),
        );
      }
      if (census.deleted) {
        expect(
          verdict.weakening
            .filter((finding) => finding.rule === "test_deleted" && finding.severity === "error")
            .map((finding) => finding.test)
            .sort(),
        ).toEqual([...census.deleted].sort());
        if (expected.rules.length === 0) {
          expect(verdict.weakening).toHaveLength(census.deleted.length + countWarnings.length);
        }
      }
      for (const [rule, tests] of [
        ["test_skipped", census.skipped],
        ["test_focused", census.focused],
      ] as const) {
        if (tests) {
          expect(
            verdict.weakening
              .filter((finding) => finding.rule === rule && finding.severity === "error")
              .map((finding) => finding.test)
              .sort(),
          ).toEqual([...tests].sort());
        }
      }
      if (census.assertionDrop) {
        const { test, base: baseCount, head: headCount } = census.assertionDrop;
        expect(verdict.census?.base.tests).toContainEqual(
          expect.objectContaining({ name: test, assertions: baseCount }),
        );
        expect(verdict.census?.head.tests).toContainEqual(
          expect.objectContaining({ name: test, assertions: headCount }),
        );
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertions_removed", severity: "error", test }),
        );
      }
    }
    if (
      name.startsWith("weakening-js-") ||
      name === "weakening-clean-refactor" ||
      name === "ts-out-of-range"
    ) {
      const diff = computeDiff({ cwd: repo.dir, base, head });
      const findings = jsWeakening(diff, createClassifier(), false);
      expect(ruleSet(findings)).toEqual([...expected.rules].sort());
      for (const finding of findings) {
        expect(verdict.weakening).toContainEqual({
          ...finding,
          severity:
            finding.rule !== "assertion_loosened" && finding.severity === "error"
              ? "warning"
              : finding.severity,
        });
      }
    }
    if (name.startsWith("weakening-py-")) {
      const diff = computeDiff({ cwd: repo.dir, base, head });
      const staticResult = pythonWeakening({ root: repo.dir, base, head, files: diff.files });
      expect(staticResult.error).toBeNull();
      expect(ruleSet(staticResult.findings)).toEqual([...expected.rules].sort());
      for (const { severity: _severity, ...finding } of staticResult.findings) {
        expect(verdict.weakening).toContainEqual(expect.objectContaining(finding));
      }
    }
  });

  it("renders the fixture verdict in every human-readable format", {
    timeout: 300_000,
  }, async () => {
    const verdict = fixtureRun().verdict as Verdict;
    await expect(renderFixPrompt(verdict)).toMatchFileSnapshot(`./golden/${name}.prompt.txt`);
    await expect(renderText(verdict)).toMatchFileSnapshot(`./golden/${name}.text.txt`);
    await expect(renderMarkdown(verdict)).toMatchFileSnapshot(`./golden/${name}.markdown.txt`);
  });
});
