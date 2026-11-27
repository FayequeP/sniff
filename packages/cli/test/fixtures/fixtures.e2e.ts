import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeDiff } from "../../src/diff.js";
import type { Verdict } from "../../src/verdict.js";
import { pythonWeakening } from "../../src/weakening/py.js";
import { buildFixtureRepo, type FixtureRepo, listFixtures, ruleSet, runSniff } from "./harness.js";

const schema = JSON.parse(
  readFileSync(new URL("../../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);
const censusExpectations: Record<
  string,
  {
    status: Verdict["status"];
    rules: string[];
    deleted?: string[];
    errorCode?: "census_unverified";
  }
> = {
  "py-pytest-strong": { status: "pass", rules: [] },
  "py-pytest-weak": { status: "pass", rules: [] },
  "ts-jest-strong": { status: "pass", rules: [] },
  "ts-out-of-range": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["classify > splits at 80"],
  },
  "ts-vitest-weak": { status: "pass", rules: [] },
  "weakening-clean-refactor": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["math > adds", "math > multiplies"],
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

  beforeAll(() => {
    fixture = buildFixtureRepo(name);
  });

  afterAll(() => fixture?.repo.cleanup());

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
    if (existsSync(join(repo.dir, "package.json"))) {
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
    const run = runSniff(repo.dir, ["--base", base, "--head", "HEAD", "--no-mutation"]);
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
      [...new Set([...expected.rules, ...(census?.rules ?? [])])].sort(),
    );
    if (census) {
      expect(verdict.census?.base.state).toBe("ok");
      expect(verdict.census?.head.state).toBe("ok");
      if (census.errorCode) {
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "census_unverified",
            severity: "warning",
            file: "pyproject.toml",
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
          expect(verdict.weakening).toHaveLength(census.deleted.length);
        }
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
});
