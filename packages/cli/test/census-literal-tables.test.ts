import {
  constants,
  cpSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest";
type Mode = "working" | "fixed";
type Shape = "test.each" | "it.each" | "describe.each";
type LossShape = Shape | "sibling";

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
  const destination = path.join(repo.dir, "node_modules", runner);
  if (runner === "jest") {
    symlinkSync(runners.jest as string, destination, "dir");
  } else {
    const source = realpathSync(runners.vitest as string);
    cpSync(source, destination, { recursive: true, mode: constants.COPYFILE_FICLONE });
    const dependencies = path.join(destination, "node_modules");
    mkdirSync(dependencies, { recursive: true });
    for (const name of readdirSync(path.dirname(source))) {
      if (name === path.basename(source) || name === ".bin") continue;
      const dependency = path.join(path.dirname(source), name);
      const target = path.join(dependencies, name);
      if (
        statSync(dependency, { throwIfNoEntry: false })?.isDirectory() &&
        !statSync(target, { throwIfNoEntry: false })
      )
        symlinkSync(realpathSync(dependency), target, "dir");
    }
    expect(realpathSync(destination)).toBe(
      path.join(realpathSync(path.dirname(destination)), path.basename(destination)),
    );
  }
  return repo;
}

function source(
  runner: Runner,
  owner: Shape | null,
  side: "base" | "head",
  lossShape: LossShape | null = null,
): string {
  const imports =
    runner === "vitest" ? "import { describe, expect, it, test } from 'vitest';\n" : "";
  const load =
    runner === "vitest" ? "await import('node:assert/strict')" : "require('node:assert/strict')";
  const body = (shape: Shape) =>
    owner === shape
      ? `const { equal } = ${load}; equal(1, 1); expect(1).toBe(1);`
      : `expect(1).toBe(1); ${owner || side === "base" || (lossShape && lossShape !== shape) ? "expect(2).toBe(2);" : ""}`;
  const async = (shape: Shape) => (runner === "vitest" && owner === shape ? "async " : "");
  const siblingBody = `expect(4).toBe(4); ${(!owner && lossShape !== "sibling") || side === "base" ? "expect(5).toBe(5);" : ""}`;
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
    ])("blocks an isolated %s %s assertion loss", (mode, shape) =>
      check(runner, mode, null, shape),
    );

    it.each<Mode>(["working", "fixed"])(
      "blocks a single sibling loss beside unchanged table rows (%s)",
      (mode) => check(runner, mode, null, "sibling"),
    );

    it.each<Mode>(["working", "fixed"])(
      "keeps a table runtime loss with another body edit advisory (%s)",
      (mode) => checkAdvisory(runner, mode, "test.each"),
    );

    it.each<Mode>(["working", "fixed"])(
      "keeps a single sibling runtime loss with another body edit advisory (%s)",
      (mode) => checkAdvisory(runner, mode, "sibling"),
    );

    it.each<[Mode, Shape]>([
      ["working", "test.each"],
      ["working", "it.each"],
      ["working", "describe.each"],
      ["fixed", "test.each"],
      ["fixed", "it.each"],
      ["fixed", "describe.each"],
    ])("masks all rows beside a %s %s unsupported owner", (mode, owner) =>
      check(runner, mode, owner),
    );
  });
});

function check(
  runner: Runner,
  mode: Mode,
  owner: Shape | null,
  lossShape: LossShape | null = null,
) {
  const repo = fixture(runner);
  repo.write("literal-tables.test.js", source(runner, owner, "base"));
  const base = repo.commit("base");
  repo.write("literal-tables.test.js", source(runner, owner, "head", lossShape));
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
          assertions: owner
            ? null
            : shape === "sibling"
              ? lossShape === "sibling" && side === "head"
                ? 1
                : 2
              : side === "base" || (lossShape && lossShape !== shape)
                ? 2
                : 1,
        }))
        .sort(byName),
    );
  }

  const tableNames = expected
    .filter((test) => test.shape !== "sibling" && (!lossShape || test.shape === lossShape))
    .map((test) => test.name);
  const losses = verdict.weakening.filter(
    (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
  );
  expect(losses.map(({ test }) => test).sort()).toEqual(
    (owner || lossShape === "sibling" ? ["safe sibling"] : tableNames).sort(),
  );
  for (const loss of losses) {
    expect(loss).toMatchObject({
      severity: "error",
      file: "literal-tables.test.js",
      detail: owner
        ? expect.stringMatching(
            /^1 assertion removed from a test that passed before and after \(base line .* Restore the assertion, or have a maintainer approve the removal by overriding the required check\.$/,
          )
        : "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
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
      expected.map((test) => test.name).sort(),
    );
  }
}

function checkAdvisory(runner: Runner, mode: Mode, shape: "test.each" | "sibling") {
  const repo = fixture(runner);
  const before = source(runner, null, "base");
  const after =
    shape === "test.each"
      ? before.replace("expect(1).toBe(1); expect(2).toBe(2);", "void 0; expect(1).toBe(1);")
      : before.replace("expect(4).toBe(4); expect(5).toBe(5);", "void 0; expect(4).toBe(4);");
  expect(after).not.toBe(before);
  repo.write("literal-tables.test.js", before);
  const base = repo.commit("base");
  repo.write("literal-tables.test.js", after);
  const head = mode === "fixed" ? repo.commit("head") : undefined;
  const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });

  expect(verdict, JSON.stringify({ runner, mode, verdict })).toMatchObject({
    status: "pass",
    error: null,
    census: { base: { state: "ok" }, head: { state: "ok" } },
  });
  const expected = expectedCases(runner);
  for (const side of ["base", "head"] as const) {
    const tests = verdict.census?.[side].tests ?? [];
    expect(tests).toHaveLength(expected.length);
    for (const test of expected) {
      expect(tests.find((item) => item.identity === test.identity)).toMatchObject({
        name: test.name,
        status: "passed",
        assertions: side === "head" && shape === test.shape ? 1 : 2,
      });
    }
  }
  expect(
    verdict.weakening.filter(
      (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
    ),
  ).toEqual([]);
  const warnings = verdict.weakening.filter(
    (finding) =>
      finding.rule === "assertions_removed" &&
      finding.severity === "warning" &&
      finding.detail ===
        "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
  );
  expect(warnings.map((finding) => finding.test).sort()).toEqual(
    expected
      .filter((test) => test.shape === shape)
      .map((test) => test.name)
      .sort(),
  );
}
