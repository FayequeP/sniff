import type { ChangedFile } from "../diff.js";
import { adapterForRunner } from "../languages/index.js";
import type { WeakeningFinding } from "../verdict.js";
import type { AssertionLossProof, AssertionRemovalProof } from "../weakening/assertion-loss.js";
import type { AnyCensusCase as CensusCase, AnyCensusRun as CensusRun } from "./types.js";

const identity = (test: { name: string | null; identity?: string }) => test.identity ?? test.name;
const sameRunner = (a: { file: string; runner?: string }, b: { file: string; runner?: string }) =>
  a.runner === "mocha" || b.runner === "mocha"
    ? a.runner === b.runner
    : a.runner && b.runner
      ? a.runner === b.runner
      : a.file.endsWith(".py") === b.file.endsWith(".py");

export function matchCensus(base: CensusRun, head: CensusRun, files: readonly ChangedFile[]) {
  const renamed = new Map(
    files.flatMap((file) =>
      file.status === "R" && file.oldPath ? [[file.oldPath, file.path]] : [],
    ),
  );
  const destination = (file: string) => renamed.get(file) ?? file;
  const renamedRow = (before: CensusCase, after: CensusCase) =>
    adapterForRunner(before.runner) !== undefined &&
    before.runner === after.runner &&
    before.file !== after.file &&
    destination(before.file) === after.file &&
    before.name === after.name;
  const old = new Set(base.tests);
  const current = new Set(head.tests);
  const pairs: Array<[CensusCase, CensusCase]> = [];
  const key = (test: CensusCase) =>
    `${test.runner ?? (test.file.endsWith(".py") ? "pytest" : "javascript")}\0${identity(test)}`;
  const occurrences = (tests: CensusCase[]) => {
    const counts = new Map<string, number>();
    for (const test of tests) counts.set(key(test), (counts.get(key(test)) ?? 0) + 1);
    return counts;
  };
  const baseCounts = occurrences(base.tests);
  const headCounts = occurrences(head.tests);

  const pair = (
    oldStatus: CensusCase["status"],
    headStatus: CensusCase["status"],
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
          (identity(test) === identity(before) || renamedRow(before, test)) &&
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
      pairs.push([before, after]);
    }
  };

  pair("passed", "passed", true);
  pair("passed", "passed");
  pair("skipped", "skipped");
  pair("todo", "todo");
  for (const status of ["skipped", "todo"] as const) {
    pair("passed", status);
  }
  pair("skipped", "todo");
  pair("todo", "skipped");
  pair("skipped", "passed");
  pair("todo", "passed");
  pair("failed", "failed");
  pair("passed", "failed");
  pair("failed", "passed");
  pair("failed", "skipped");
  pair("failed", "todo");
  pair("skipped", "failed");
  pair("todo", "failed");

  const ambiguousKeys = new Set(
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
  const ambiguous: Array<{ before: CensusCase[]; after: CensusCase[] }> = [];
  for (const identity of ambiguousKeys) {
    const before = [...old].filter((test) => key(test) === identity);
    const after = [...current].filter((test) => key(test) === identity);
    ambiguous.push({ before, after });
    for (const test of before) old.delete(test);
    for (const test of after) current.delete(test);
  }
  return { pairs, old, current, ambiguous, destination };
}

function countWarnings(base: CensusRun, head: CensusRun, matches: ReturnType<typeof matchCensus>) {
  const allNullFiles = (tests: CensusCase[]) => {
    const files = new Map<string, boolean>();
    for (const test of tests)
      files.set(test.file, (files.get(test.file) ?? true) && test.assertions === null);
    return files;
  };
  const baseAllNull = allNullFiles(base.tests);
  const headAllNull = allNullFiles(head.tests);
  const byFile = new Map<
    string,
    {
      tests: Set<string>;
      line: number;
      baseNull: boolean;
      headNull: boolean;
      baseAllNull: boolean;
      headAllNull: boolean;
    }
  >();
  const warn = (before?: CensusCase, after?: CensusCase) => {
    const unobservable = (test?: CensusCase) =>
      test?.assertions === null && (test.status === "passed" || test.status === "failed");
    const baseNull = unobservable(before);
    const headNull = unobservable(after);
    if (!baseNull && !headNull) return;
    const test = after ?? before;
    if (!test) return;
    const file = after?.file ?? matches.destination(test.file);
    const warning = byFile.get(file) ?? {
      tests: new Set<string>(),
      line: test.line ?? 1,
      baseNull: false,
      headNull: false,
      baseAllNull: false,
      headAllNull: false,
    };
    warning.line = Math.min(warning.line, test.line ?? 1);
    if (baseNull && before) {
      warning.tests.add(before.name);
      warning.baseNull = true;
      warning.baseAllNull ||= baseAllNull.get(before.file) === true;
    }
    if (headNull && after) {
      warning.tests.add(after.name);
      warning.headNull = true;
      warning.headAllNull ||= headAllNull.get(after.file) === true;
    }
    byFile.set(file, warning);
  };
  for (const [before, after] of matches.pairs) warn(before, after);
  for (const group of matches.ambiguous) {
    for (const test of group.before) warn(test);
    for (const test of group.after) warn(undefined, test);
  }
  for (const test of matches.old) warn(test);
  for (const test of matches.current) warn(undefined, test);
  return [...byFile].map(([file, warning]): WeakeningFinding => {
    const side =
      warning.baseNull && warning.headNull
        ? "Unobservable assertion counts were observed on the base and head sides."
        : warning.baseNull
          ? "Unobservable assertion counts were observed on the base side."
          : "Unobservable assertion counts were observed on the head side.";
    return {
      rule: "assertion_count_unverified",
      severity: "warning",
      file,
      line: warning.line,
      test: null,
      tests: [...warning.tests],
      detail: [
        `ASSERTION_CONTRACT: ${side}`,
        "The listed executed tests have counts that could not be observed reliably or attributed to a test; unsupported assertion access, uncertain ownership, runner count limitations, or source-integrity barriers may be responsible. Assertion loss cannot be verified from an unobservable count.",
        ...(warning.baseAllNull
          ? [
              "All observed tests in at least one contributing base file have null assertion counts.",
            ]
          : []),
        ...(warning.headAllNull
          ? ["All observed tests in the head file have null assertion counts."]
          : []),
      ].join(" "),
    };
  });
}

export function assertionCountWarnings(
  base: CensusRun,
  head: CensusRun,
  files: readonly ChangedFile[],
): WeakeningFinding[] {
  return countWarnings(base, head, matchCensus(base, head, files)).sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule),
  );
}

export function compareCensus(
  base: CensusRun,
  head: CensusRun,
  files: readonly ChangedFile[],
  losses: readonly AssertionLossProof[] = [],
  matches = matchCensus(base, head, files),
  removals: readonly AssertionRemovalProof[] = [],
): WeakeningFinding[] {
  const { old, current, ambiguous, destination } = matches;
  const findings = countWarnings(base, head, matches);
  const finding = (
    rule: WeakeningFinding["rule"],
    test: CensusCase,
    detail: string,
    file = test.file,
    severity: WeakeningFinding["severity"] = "error",
  ) => {
    findings.push({ rule, severity, file, line: test.line ?? 1, test: test.name, detail });
  };
  for (const [before, after] of matches.pairs) {
    if (before.status === "passed" && after.status === "passed") {
      const runtimeLoss =
        before.assertions !== null &&
        before.assertions > 0 &&
        after.assertions !== null &&
        after.assertions < before.assertions;
      const unique = (run: CensusRun, test: CensusCase) =>
        run.tests.filter(
          (candidate) =>
            candidate.file === test.file &&
            sameRunner(candidate, test) &&
            identity(candidate) === identity(test),
        ).length === 1;
      const matchesProof = (proof: AssertionLossProof) => {
        if (proof.baseFile !== before.file || proof.file !== after.file) return false;
        if (proof.language === "js") {
          if (proof.parameterized) {
            const within = (
              line: number | null,
              registration: AssertionLossProof["registration"],
            ) =>
              line !== null &&
              registration !== undefined &&
              line >= registration.startLine &&
              line <= registration.endLine;
            return (
              before.runner !== "pytest" &&
              after.runner !== "pytest" &&
              before.identity !== undefined &&
              before.identity === after.identity &&
              within(before.line, proof.baseRegistration) &&
              within(after.line, proof.registration)
            );
          }
          return (
            before.runner !== "pytest" &&
            after.runner !== "pytest" &&
            before.identity === proof.identity &&
            after.identity === proof.identity
          );
        }
        if (before.runner !== "pytest" || after.runner !== "pytest") return false;
        const nameMatches = (name: string) =>
          name === proof.identity ||
          (proof.parameterized === true &&
            name.startsWith(`${proof.identity}[`) &&
            name.endsWith("]"));
        return nameMatches(before.name) && nameMatches(after.name) && before.name === after.name;
      };
      const proofMatches = losses.filter(matchesProof);
      const staticLoss = proofMatches.length === 1 && unique(base, before) && unique(head, after);
      const removal = (() => {
        try {
          const removal = removals.filter(
            (proof) =>
              matchesProof(proof) &&
              proof.runners.some((runner) => runner === before.runner) &&
              proof.runners.some((runner) => runner === after.runner),
          );
          const removed =
            removal.length === 1 && unique(base, before) && unique(head, after)
              ? removal[0]
              : undefined;
          if (!removed) return undefined;
          const counted = before.assertions !== null && after.assertions !== null;
          const exact =
            !counted ||
            (before.assertions as number) - (after.assertions as number) === removed.removed;
          const calls = removed.removed === 1 ? "1 assertion" : `${removed.removed} assertions`;
          const lines = removed.lines
            .map(({ line, text }) => `line ${line} \`${text}\``)
            .join(", ");
          if (exact && removed.advisory === true)
            return {
              severity: "warning" as const,
              detail: `${calls} removed from a test that passed before and after (base ${lines}). The rest of the test body is unchanged, and every path the pull request changes is a test file at the same path on both sides whose source differs from its base only by whole assertion statements removed from test bodies.${
                counted
                  ? ` Executed assertions fell from ${before.assertions} to ${after.assertions}.`
                  : ""
              } This is a warning and doesn't fail the check.`,
            };
          return exact
            ? {
                severity: "error" as const,
                detail: `${calls} removed from a test that passed before and after (base ${lines}). The rest of the test body is unchanged, and every path the pull request changes is a test file at the same path on both sides whose source differs from its base only by whole assertion statements removed from test bodies.${
                  counted
                    ? ` Executed assertions fell from ${before.assertions} to ${after.assertions}.`
                    : ""
                } Restore the assertion, or have a maintainer approve the removal by overriding the required check.`,
              }
            : {
                severity: "warning" as const,
                detail: `${calls} removed (base ${lines}), but executed assertions went from ${before.assertions} to ${after.assertions}, so the removal could not be confirmed.`,
              };
        } catch {
          return undefined;
        }
      })();
      if (removal !== undefined && !(runtimeLoss && staticLoss)) {
        finding("assertions_removed", after, removal.detail, after.file, removal.severity);
      } else if (runtimeLoss || staticLoss) {
        const detail = runtimeLoss
          ? `Executed assertions fell from ${before.assertions} to ${after.assertions}.${
              staticLoss
                ? " The test's static assertion loss is corroborated."
                : " Static assertion loss could not be verified."
            }`
          : "The test's static assertion loss was not corroborated by an observable runtime count drop.";
        finding(
          "assertions_removed",
          after,
          detail,
          after.file,
          runtimeLoss && staticLoss ? "error" : "warning",
        );
      }
    }
    if (before.status === "passed" && (after.status === "skipped" || after.status === "todo")) {
      finding(
        after.status === "todo" ? "test_todo" : "test_skipped",
        after,
        `Previously passing test is ${after.status}.`,
      );
    }
  }
  for (const [before, after] of matches.pairs) {
    if (!before.claimants && !after.claimants) continue;
    if (before.claimants?.join("\n") === after.claimants?.join("\n")) continue;
    findings.push({
      rule: "census_unverified",
      severity: "warning",
      file: after.file,
      line: after.line ?? 1,
      test: after.name,
      detail:
        "Several test functions can generate this test row and one of them changed, so the row cannot be attributed reliably.",
    });
  }
  for (const { before, after } of ambiguous) {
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
