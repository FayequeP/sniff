import { mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest";
type Mode = "working" | "fixed";
type Shape = "test.each" | "it.each" | "describe.each";

const require = createRequire(import.meta.url);
const runners: Record<Runner, string | undefined> = {
  vitest: process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json")),
  jest: process.env.SNIFF_TEST_JEST,
};
const repos: Repo[] = [];

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function fixture(runner: Runner): Repo {
  const repo = createRepo();
  repos.push(repo);
  repo.write(".gitignore", "node_modules/\n");
  repo.write(
    "package.json",
    JSON.stringify({
      private: true,
      type: runner === "vitest" ? "module" : "commonjs",
      scripts: { test: runner },
      devDependencies: { [runner]: "*" },
    }),
  );
  mkdirSync(path.join(repo.dir, "node_modules"));
  symlinkSync(runners[runner] as string, path.join(repo.dir, "node_modules", runner), "dir");
  return repo;
}

function source(runner: Runner, owner: Shape | null, side: "base" | "head"): string {
  const imports =
    runner === "vitest" ? "import { describe, expect, it, test } from 'vitest';\n" : "";
  const load =
    runner === "vitest" ? "await import('node:assert/strict')" : "require('node:assert/strict')";
  const body = (shape: Shape) =>
    owner === shape
      ? `const { equal } = ${load}; equal(1, 1); expect(1).toBe(1);`
      : `expect(1).toBe(1); ${owner || side === "base" ? "expect(2).toBe(2);" : ""}`;
  const async = (shape: Shape) => (runner === "vitest" && owner === shape ? "async " : "");
  const siblingBody = `expect(4).toBe(4); ${!owner || side === "base" ? "expect(5).toBe(5);" : ""}`;
  return `${imports}
test.each([['alpha', 3], ['beta', 7]])('test %s has %i [%#]', ${async("test.each")}() => { ${body("test.each")} });
it.each([{ label: 'red', value: 2 }, { label: 'blue', value: 8 }])('it $label has $value', ${async("it.each")}() => { ${body("it.each")} });
describe.each([['east', 11], ['west', 19]])('suite %s has %i', () => {
  test('nested', ${async("describe.each")}() => { ${body("describe.each")} });
});
test('safe sibling', () => { ${siblingBody} });
`;
}

function expectedCases(runner: Runner) {
  const nested = (suite: string) => ({
    shape: "describe.each" as const,
    name: runner === "vitest" ? `${suite} > nested` : `${suite} nested`,
    identity: JSON.stringify([suite, "nested"]),
  });
  return [
    {
      shape: "test.each",
      name: "test alpha has 3 [0]",
      identity: JSON.stringify(["test alpha has 3 [0]"]),
    },
    {
      shape: "test.each",
      name: "test beta has 7 [1]",
      identity: JSON.stringify(["test beta has 7 [1]"]),
    },
    { shape: "it.each", name: "it red has 2", identity: JSON.stringify(["it red has 2"]) },
    { shape: "it.each", name: "it blue has 8", identity: JSON.stringify(["it blue has 8"]) },
    nested("suite east has 11"),
    nested("suite west has 19"),
    { shape: "sibling", name: "safe sibling", identity: JSON.stringify(["safe sibling"]) },
  ];
}

describe.each<Runner>(["vitest", "jest"])("%s literal table ownership", (runner) => {
  describe.skipIf(!runners[runner])("installed runner", { timeout: 120_000 }, () => {
    it.each<Mode>(["working", "fixed"])(
      "blocks table assertion losses while preserving an unrelated sibling (%s)",
      (mode) => check(runner, mode, null),
    );

    it.each<[Mode, Shape]>([
      ["working", "test.each"],
      ["working", "it.each"],
      ["working", "describe.each"],
      ["fixed", "test.each"],
      ["fixed", "it.each"],
      ["fixed", "describe.each"],
    ])("marks every %s %s owner without hiding independent losses", (mode, owner) =>
      check(runner, mode, owner),
    );
  });
});

function check(runner: Runner, mode: Mode, owner: Shape | null) {
  const repo = fixture(runner);
  repo.write("literal-tables.test.js", source(runner, owner, "base"));
  const base = repo.commit("base");
  repo.write("literal-tables.test.js", source(runner, owner, "head"));
  const head = mode === "fixed" ? repo.commit("head") : undefined;
  const status = repo.git("status", "--porcelain", "--untracked-files=all");
  const worktrees = repo.git("worktree", "list", "--porcelain");
  const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });

  expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
  expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
  const expected = expectedCases(runner);
  const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
  for (const side of ["base", "head"] as const) {
    const tests = verdict.census?.[side].tests ?? [];
    const actual = tests.map(({ name, identity, status, file, runner }) => ({
      name,
      identity,
      status,
      file,
      runner,
    }));
    expect(actual.sort(byName), JSON.stringify({ runner, mode, owner, side })).toEqual(
      expected
        .map(({ name, identity }) => ({
          name,
          identity,
          file: "literal-tables.test.js",
          runner,
          status: "passed",
        }))
        .sort(byName),
    );
  }

  const counts = Object.fromEntries(
    (["base", "head"] as const).map((side) => [
      side,
      verdict.census?.[side].tests.map(({ name, assertions }) => ({ name, assertions })) ?? [],
    ]),
  );
  expect(verdict, JSON.stringify({ runner, mode, owner, counts })).toMatchObject({
    status: "fail",
    error: null,
    census: { base: { state: "ok" }, head: { state: "ok" } },
  });

  for (const side of ["base", "head"] as const) {
    expect(counts[side]?.sort(byName), JSON.stringify({ runner, mode, owner, side })).toEqual(
      expected
        .map(({ name, shape }) => ({
          name,
          assertions:
            shape === "sibling"
              ? owner && side === "head"
                ? 1
                : 2
              : shape === owner
                ? null
                : owner || side === "base"
                  ? 2
                  : 1,
        }))
        .sort(byName),
    );
  }

  const tableNames = expected.filter((test) => test.shape !== "sibling").map((test) => test.name);
  const losses = verdict.weakening.filter(
    (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
  );
  expect(losses.map(({ test }) => test).sort()).toEqual(
    (owner ? ["safe sibling"] : tableNames).sort(),
  );
  for (const loss of losses) {
    expect(loss).toMatchObject({
      severity: "error",
      file: "literal-tables.test.js",
      detail: "Executed assertions fell from 2 to 1.",
    });
  }
  const warnings = verdict.weakening.filter(
    (finding) => finding.rule === "assertion_count_unverified",
  );
  if (!owner) {
    expect(warnings).toEqual([]);
  } else {
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      severity: "warning",
      file: "literal-tables.test.js",
      test: null,
    });
    expect([...(warnings[0]?.tests ?? [])].sort()).toEqual(
      expected
        .filter((test) => test.shape === owner)
        .map((test) => test.name)
        .sort(),
    );
  }
}
