import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import type { Verdict } from "../../src/verdict.js";
import { buildFixtureRepo, type FixtureRepo, listFixtures } from "./harness.js";

const fixtures = listFixtures().filter(
  (name) => name.startsWith("weakening-js-") || name === "weakening-clean-refactor",
);
const staticStatuses: Record<string, Verdict["status"]> = {
  "weakening-clean-refactor": "skipped",
  "weakening-js-assertion-loosened": "fail",
  "weakening-js-assertions-removed": "pass",
  "weakening-js-parse-failed": "pass",
  "weakening-js-unverified": "pass",
};
const staticRunner = `
  import { createClassifier } from ${JSON.stringify(new URL("../../dist/classify.js", import.meta.url).href)};
  import { computeDiff } from ${JSON.stringify(new URL("../../dist/diff.js", import.meta.url).href)};
  import { buildVerdict } from ${JSON.stringify(new URL("../../dist/verdict.js", import.meta.url).href)};
  import { jsWeakening } from ${JSON.stringify(new URL("../../dist/weakening/js.js", import.meta.url).href)};
  const [cwd, base, head] = process.argv.slice(1);
  const diff = computeDiff({ cwd, base, head });
  const weakening = jsWeakening(diff, createClassifier(), false);
  process.stdout.write(JSON.stringify(buildVerdict({ base: diff.base, head: diff.head, weakening, durationMs: 0 })));
`;

describe("JS/TS weakening fixtures", () => {
  const built: FixtureRepo[] = [];
  afterAll(() => {
    for (const fixture of built) fixture.repo.cleanup();
  });

  it.each(fixtures)("%s fires exactly its rule, in its status, in under 5 s", (name) => {
    const fixture = buildFixtureRepo(name);
    built.push(fixture);
    const started = performance.now();
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", staticRunner, fixture.repo.dir, fixture.base, "HEAD"],
      { cwd: fixture.repo.dir, encoding: "utf8" },
    );
    const elapsed = performance.now() - started;
    expect(result.status, result.stderr).toBe(0);
    const verdict = JSON.parse(result.stdout) as Verdict;
    expect(verdict.weakening.map((finding) => finding.rule)).toEqual(fixture.expected.rules);
    expect(verdict.status).toBe(staticStatuses[name] ?? fixture.expected.status);
    expect(elapsed).toBeLessThan(5000);
  });
});
