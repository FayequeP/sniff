import type { ChangedFile } from "../diff.js";
import type { WeakeningFinding } from "../verdict.js";
import type { CensusCase, CensusRun } from "./types.js";

export function compareCensus(
  base: CensusRun,
  head: CensusRun,
  files: readonly ChangedFile[],
): WeakeningFinding[] {
  const renamed = new Map(
    files.flatMap((file) =>
      file.status === "R" && file.oldPath ? [[file.oldPath, file.path]] : [],
    ),
  );
  const destination = (file: string) => renamed.get(file) ?? file;
  const sameRunner = (
    a: { file: string; runner?: string },
    b: { file: string; runner?: string },
  ) =>
    a.runner && b.runner
      ? a.runner === b.runner
      : a.file.endsWith(".py") === b.file.endsWith(".py");
  const old = new Set(base.tests);
  const current = new Set(head.tests);
  const findings: WeakeningFinding[] = [];
  const identity = (test: { name: string | null; identity?: string }) => test.identity ?? test.name;
  const key = (test: CensusCase) =>
    `${test.runner ?? (test.file.endsWith(".py") ? "pytest" : "javascript")}\0${identity(test)}`;
  const occurrences = (tests: CensusCase[]) => {
    const counts = new Map<string, number>();
    for (const test of tests) counts.set(key(test), (counts.get(key(test)) ?? 0) + 1);
    return counts;
  };
  const baseCounts = occurrences(base.tests);
  const headCounts = occurrences(head.tests);

  const finding = (
    rule: WeakeningFinding["rule"],
    test: CensusCase,
    detail: string,
    file = test.file,
  ) => {
    findings.push({ rule, severity: "error", file, line: test.line ?? 1, test: test.name, detail });
  };

  const pair = (
    oldStatus: CensusCase["status"],
    headStatus: CensusCase["status"],
    onPair: (before: CensusCase, after: CensusCase) => void,
    preserveCounts = false,
  ) => {
    const sorted = [...old]
      .filter((test) => test.status === oldStatus)
      .sort((a, b) =>
        preserveCounts
          ? (b.assertions ?? 0) - (a.assertions ?? 0)
          : (a.assertions ?? 0) - (b.assertions ?? 0),
      );
    for (const before of sorted) {
      const candidates = [...current].filter(
        (test) =>
          test.status === headStatus &&
          identity(test) === identity(before) &&
          sameRunner(test, before) &&
          (test.file === destination(before.file) ||
            (baseCounts.get(key(before)) === 1 && headCounts.get(key(test)) === 1)) &&
          (!preserveCounts ||
            before.assertions === null ||
            test.assertions === null ||
            test.assertions >= before.assertions),
      );
      candidates.sort((a, b) => {
        const counts = preserveCounts
          ? (a.assertions ?? 0) - (b.assertions ?? 0)
          : (b.assertions ?? 0) - (a.assertions ?? 0);
        return (
          (preserveCounts ? Number(a.assertions === null) - Number(b.assertions === null) : 0) ||
          counts ||
          Number(b.file === destination(before.file)) - Number(a.file === destination(before.file))
        );
      });
      const after = candidates[0];
      if (!after) continue;
      old.delete(before);
      current.delete(after);
      onPair(before, after);
    }
  };

  const compareCounts = (before: CensusCase, after: CensusCase) => {
    if (before.assertions !== null && before.assertions > 0 && after.assertions === null) {
      findings.push({
        rule: "assertion_count_unverified",
        severity: "warning",
        file: after.file,
        line: after.line ?? 1,
        test: after.name,
        detail:
          "The base assertion count was observable, but the head count is not; assertion loss cannot be verified.",
      });
      return;
    }
    if (
      before.assertions !== null &&
      before.assertions > 0 &&
      after.assertions !== null &&
      after.assertions < before.assertions
    ) {
      finding(
        "assertions_removed",
        after,
        `Executed assertions fell from ${before.assertions} to ${after.assertions}.`,
      );
    }
  };
  pair("passed", "passed", compareCounts, true);
  pair("passed", "passed", compareCounts);
  pair("skipped", "skipped", () => {});
  pair("todo", "todo", () => {});
  for (const status of ["skipped", "todo"] as const) {
    pair("passed", status, (_before, after) => {
      finding(
        status === "todo" ? "test_todo" : "test_skipped",
        after,
        `Previously passing test is ${status}.`,
      );
    });
  }
  pair("skipped", "todo", () => {});
  pair("todo", "skipped", () => {});
  pair("skipped", "passed", () => {});
  pair("todo", "passed", () => {});

  const ambiguous = new Set(
    [...old]
      .filter((before) =>
        [...current].some(
          (after) =>
            identity(before) === identity(after) &&
            sameRunner(before, after) &&
            destination(before.file) !== after.file,
        ),
      )
      .map(key),
  );
  for (const identity of ambiguous) {
    const before = [...old].filter((test) => key(test) === identity);
    const after = [...current].filter((test) => key(test) === identity);
    const file = after[0]?.file ?? destination(before[0]?.file ?? ".");
    findings.push({
      rule: "census_unverified",
      severity: "warning",
      file,
      line: after[0]?.line ?? 1,
      test: after[0]?.name ?? null,
      detail:
        "Duplicate test names moved between files, so their identities cannot be paired reliably.",
    });
    for (const test of before) old.delete(test);
    for (const test of after) current.delete(test);
  }

  for (const test of old) {
    finding(
      "test_deleted",
      test,
      "The test was present in the base census but absent at head.",
      destination(test.file),
    );
  }
  for (const test of current) {
    if (test.status === "skipped" || test.status === "todo") {
      finding(
        test.status === "todo" ? "test_todo" : "test_skipped",
        test,
        `New test is ${test.status}.`,
      );
    }
  }

  const oldFocused = new Set(base.focused);
  for (const focus of head.focused) {
    const previous = [...oldFocused].find(
      (item) =>
        identity(item) === identity(focus) &&
        sameRunner(item, focus) &&
        destination(item.file) === focus.file,
    );
    if (previous) {
      oldFocused.delete(previous);
      continue;
    }
    findings.push({
      rule: "test_focused",
      severity: "error",
      file: focus.file,
      line: focus.line ?? 1,
      test: focus.name,
      detail: "The test runner observed a newly focused test or suite.",
    });
  }

  return findings.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule),
  );
}
