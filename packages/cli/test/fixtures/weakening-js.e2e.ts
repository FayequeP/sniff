import { afterAll, describe, expect, it } from "vitest";
import type { Verdict } from "../../src/verdict.js";
import { buildFixtureRepo, type FixtureRepo, listFixtures, runSniff } from "./harness.js";

const fixtures = listFixtures().filter(
  (name) => name.startsWith("weakening-js-") || name === "weakening-clean-refactor",
);

describe("JS/TS weakening fixtures", () => {
  const built: FixtureRepo[] = [];
  afterAll(() => {
    for (const fixture of built) fixture.repo.cleanup();
  });

  it.each(fixtures)("%s fires exactly its rule, in its status, in under 5 s", (name) => {
    const fixture = buildFixtureRepo(name);
    built.push(fixture);
    const started = performance.now();
    const verdict = runSniff(fixture.repo.dir, [
      "--base",
      fixture.base,
      "--head",
      "HEAD",
      "--no-mutation",
    ]).verdict as Verdict;
    const elapsed = performance.now() - started;
    expect(verdict.weakening.map((finding) => finding.rule)).toEqual(fixture.expected.rules);
    expect(verdict.status).toBe(fixture.expected.status);
    expect(elapsed).toBeLessThan(5000);
  });
});
