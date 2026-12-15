import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BudgetExceeded, type RunBudget } from "../budget.js";
import { type ChangedFile, git } from "../diff.js";
import { ADAPTERS, adapterFor } from "../languages/index.js";
import type { LanguageAdapter, TestFacts } from "../languages/types.js";
import type { WeakeningFinding } from "../verdict.js";
import { looseningPatterns } from "./loosening.js";

export interface AdapterWeakeningInput {
  root: string;
  base: string;
  head?: string;
  files: readonly ChangedFile[];
  budget?: RunBudget;
}

interface AdapterSource {
  adapter: LanguageAdapter;
  path: string;
  oldPath?: string;
  status: ChangedFile["status"];
  baseTest: boolean;
  base: string | null;
  head: string | null;
}

type Scanned = { base: TestFacts[] | string; head: TestFacts[] | string };

interface Located {
  file: string;
  test: TestFacts;
}

type Row = { key: string; skips: string[] };
type ParamGroup = TestFacts["params"][number];

export function adapterWeakening({
  root,
  base,
  head,
  files,
  budget,
}: AdapterWeakeningInput): WeakeningFinding[] {
  if (ADAPTERS.length === 0) return [];
  budget?.check();
  const show = (rev: string, path: string) => {
    try {
      return git(root, ["show", `${rev}:${path}`], budget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return null;
    }
  };
  const readHead = (path: string) => {
    if (head) return show(head, path);
    try {
      return readFileSync(join(root, path), "utf8");
    } catch {
      return null;
    }
  };
  const findings: WeakeningFinding[] = [];
  const sources: AdapterSource[] = [];
  for (const file of files) {
    const before = file.oldPath ?? file.path;
    for (const adapter of ADAPTERS) {
      if (!adapter.config) continue;
      if (!adapter.config.matches(before) && !adapter.config.matches(file.path)) continue;
      const baseText = file.status === "A" ? null : show(base, before);
      const headText = file.status === "D" ? null : readHead(file.path);
      try {
        findings.push(...adapter.config.findings(file.path, baseText, headText));
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        findings.push({
          rule: "test_config_changed",
          severity: "warning",
          file: file.path,
          line: 1,
          test: null,
          detail: `the ${adapter.id} test configuration change could not be analyzed`,
        });
      }
    }
    const baseAdapter = file.status === "A" ? undefined : adapterFor(before);
    const headAdapter = file.status === "D" ? undefined : adapterFor(file.path);
    const add = (source: AdapterSource) => {
      try {
        findings.push(
          ...(source.adapter.sourceFindings?.(source.path, source.base, source.head) ?? []),
        );
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file: source.path,
          line: 1,
          test: null,
          detail: `the ${source.adapter.id} source checks for this file failed, so it was not verified`,
        });
      }
      sources.push(source);
    };
    if (baseAdapter && baseAdapter === headAdapter) {
      add({
        adapter: baseAdapter,
        path: file.path,
        oldPath: file.oldPath,
        status: file.status,
        baseTest: baseAdapter.classify(before) === "test",
        base: show(base, before),
        head: readHead(file.path),
      });
      continue;
    }
    if (baseAdapter)
      add({
        adapter: baseAdapter,
        path: before,
        status: "D",
        baseTest: baseAdapter.classify(before) === "test",
        base: show(base, before),
        head: null,
      });
    if (headAdapter)
      add({
        adapter: headAdapter,
        path: file.path,
        status: "A",
        baseTest: false,
        base: null,
        head: readHead(file.path),
      });
  }
  budget?.check();
  const scanned = new Map<AdapterSource, Scanned>();
  for (const adapter of new Set(sources.map((source) => source.adapter))) {
    const own = sources.filter((source) => source.adapter === adapter);
    const requests = own.flatMap((source) => [
      ...(source.base === null
        ? []
        : [{ path: source.oldPath ?? source.path, source: source.base }]),
      ...(source.head === null ? [] : [{ path: source.path, source: source.head }]),
    ]);
    let results: (TestFacts[] | string)[] = [];
    try {
      if (requests.length) results = adapter.scan(requests, budget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      results = requests.map(() => `the ${adapter.id} scanner failed`);
    }
    let next = 0;
    for (const source of own) {
      scanned.set(source, {
        base: source.base === null ? [] : (results[next++] ?? "no scan result"),
        head: source.head === null ? [] : (results[next++] ?? "no scan result"),
      });
    }
  }
  findings.push(...testFindings(sources, scanned));
  return findings.sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  );
}

export function compareTestFacts(
  file: string,
  base: TestFacts[] | string,
  head: TestFacts[] | string,
): WeakeningFinding[] {
  const source = { path: file, status: "M" as const, baseTest: true, base: "", head: "" };
  return testFindings([source], new Map([[source, { base, head }]]));
}

function testFindings(
  sources: readonly Omit<AdapterSource, "adapter">[],
  scanned: Map<Omit<AdapterSource, "adapter">, Scanned>,
): WeakeningFinding[] {
  const findings: WeakeningFinding[] = [];
  const pairs: [Located, Located][] = [];
  const gone: { source: Omit<AdapterSource, "adapter">; located: Located }[] = [];
  const added = new Map<string, Located[]>();

  for (const source of sources) {
    const baseFile = source.oldPath ?? source.path;
    if (source.status === "D" && source.baseTest) {
      findings.push({
        rule: "test_file_deleted",
        severity: "error",
        file: source.path,
        line: 1,
        test: null,
        detail: `test file ${source.path} was deleted`,
      });
    }
    const { base: baseTests = [], head: headTests = [] } = scanned.get(source) ?? {};
    if (typeof baseTests === "string" || typeof headTests === "string") {
      if (source.status === "D") continue;
      const failed = [
        typeof baseTests === "string" ? `base: ${baseTests}` : null,
        typeof headTests === "string" ? `head: ${headTests}` : null,
      ].filter((reason) => reason !== null);
      const count = typeof baseTests === "string" ? null : baseTests.length;
      findings.push({
        rule: "test_parse_failed",
        severity: "warning",
        file: source.path,
        line: 1,
        test: null,
        detail: `could not parse ${failed.join("; ")}; ${count === null ? "its tests" : `${count} base test${count === 1 ? "" : "s"}`} could not be verified`,
      });
      continue;
    }
    const before = new Map(baseTests.map((test) => [test.name, test]));
    for (const test of headTests) {
      const old = before.get(test.name);
      const located = { file: source.path, test };
      if (old) {
        pairs.push([{ file: baseFile, test: old }, located]);
        before.delete(test.name);
      } else {
        added.set(test.hash, [...(added.get(test.hash) ?? []), located]);
      }
    }
    for (const test of before.values()) gone.push({ source, located: { file: baseFile, test } });
  }

  for (const { source, located } of gone) {
    const renamed = added.get(located.test.hash)?.shift();
    if (renamed) {
      pairs.push([located, renamed]);
    } else if (source.status !== "D") {
      findings.push({
        rule: "test_deleted",
        severity: "error",
        file: located.file,
        line: located.test.line,
        test: `${located.file}::${located.test.name}`,
        detail: `test ${located.test.name} was removed and not moved to another changed test file`,
      });
    }
  }

  for (const { file, test } of [...added.values()].flat()) {
    if (test.assertions === 0) findings.push(noAssertions(file, test));
  }

  for (const [before, after] of pairs) {
    const { file, test } = after;
    const id = `${file}::${test.name}`;
    const skipped = (skips: string[], what: string, target: string) => {
      if (skips.length === 0) return;
      findings.push({
        rule: "test_skipped",
        severity: "error",
        file,
        line: test.line,
        test: target,
        detail: `${what} is newly skipped by ${[...new Set(skips)].join(", ")}`,
      });
    };
    skipped(newItems(before.test.skips, test.skips), "test", id);
    for (const [old, row] of pairRows(before.test.params, test.params)) {
      if (row) {
        skipped(newItems(old.skips, row.skips), `parameter row [${row.key}]`, `${id}[${row.key}]`);
      } else {
        findings.push({
          rule: "test_deleted",
          severity: "error",
          file,
          line: test.line,
          test: `${id}[${old.key}]`,
          detail: `parameter row [${old.key}] of ${test.name} was removed`,
        });
      }
    }
    if (test.assertions < before.test.assertions) {
      findings.push({
        rule: "assertions_removed",
        severity: "warning",
        file,
        line: test.line,
        test: id,
        detail: `assertions fell from ${before.test.assertions} to ${test.assertions}`,
      });
    }
    if (test.expectsPanic && !before.test.expectsPanic) {
      findings.push({
        rule: "assertion_loosened",
        severity: "warning",
        file,
        line: test.line,
        test: id,
        detail: "the test now expects a panic, which can hide a failing assertion",
      });
    }
    const patterns = looseningPatterns(before.test.patterns, test.patterns);
    if (patterns.length > 0) {
      findings.push({
        rule: "assertion_loosened",
        severity: "warning",
        file,
        line: test.line,
        test: id,
        detail: patterns.join("; "),
      });
    }
    if (test.hash !== before.test.hash && test.assertions === 0) {
      findings.push(noAssertions(file, test));
    }
  }
  return findings;
}

function newItems(before: readonly string[], after: readonly string[]): string[] {
  const remaining = [...before];
  return after.filter((item) => {
    const at = remaining.indexOf(item);
    if (at === -1) return true;
    remaining.splice(at, 1);
    return false;
  });
}

function pairRows(
  before: readonly ParamGroup[],
  after: readonly ParamGroup[],
): [Row, Row | undefined][] {
  const pairs: [Row, Row | undefined][] = [];
  const remaining = [...after];
  for (const { group, rows } of before) {
    const at = remaining.findIndex((other) => other.group === group);
    const found = at === -1 ? [] : remaining.splice(at, 1)[0]?.rows;
    if (!rows || !found) continue;
    const pool = [...found];
    const unmatched = rows.filter((row) => {
      const match = pool.findIndex((other) => other.key === row.key);
      if (match === -1) return true;
      pairs.push([row, pool.splice(match, 1)[0]]);
      return false;
    });
    for (const row of unmatched) pairs.push([row, pool.shift()]);
  }
  return pairs;
}

function noAssertions(file: string, test: TestFacts): WeakeningFinding {
  return {
    rule: "no_assertions",
    severity: "warning",
    file,
    line: test.line,
    test: `${file}::${test.name}`,
    detail: "added or changed test has no assertions",
  };
}
