import { describe, expect, it } from "vitest";
import { compareCensus, matchCensus } from "../src/census/compare.js";
import type { AnyCensusRun, CensusRunner } from "../src/census/types.js";

function run(runner: CensusRunner | undefined, file = "test/example.js"): AnyCensusRun {
  return {
    tests: [
      {
        file,
        name: "suite > case",
        identity: JSON.stringify(["suite", "case"]),
        ...(runner ? { runner } : {}),
        status: "passed",
        assertions: null,
        line: null,
      },
    ],
    focused: [],
    state: "ok",
    reason: null,
  };
}

describe("Mocha census matching", () => {
  it.each(["jest", "vitest", undefined] as const)(
    "does not pair an internal Mocha case with runner %s",
    (runner) => {
      const matches = matchCensus(run("mocha"), run(runner), []);
      expect(matches.pairs).toHaveLength(0);
      expect(matches.old.size).toBe(1);
      expect(matches.current.size).toBe(1);
    },
  );

  it("pairs structured Mocha identities across a file rename", () => {
    const base = run("mocha");
    const head = run("mocha", "test/renamed.js");
    const files = [
      { path: "test/renamed.js", oldPath: "test/example.js", status: "R" as const, ranges: [] },
    ];
    expect(matchCensus(base, head, files).pairs).toHaveLength(1);
    expect(compareCensus(base, head, files).map((finding) => finding.rule)).toEqual([
      "assertion_count_unverified",
    ]);
  });
});
