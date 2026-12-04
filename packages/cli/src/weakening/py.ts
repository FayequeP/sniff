import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import picomatch from "picomatch";
import { BudgetExceeded, RunBudget, spawnWithBudget } from "../budget.js";
import { type ChangedFile, computeDiff, type FileStatus, GitError, git } from "../diff.js";
import type { VerdictError, WeakeningFinding } from "../verdict.js";
import type { AssertionLossProof } from "./assertion-loss.js";

const SCANNER = fileURLToPath(new URL("../../py/sniff_pyscan.py", import.meta.url));

const CONFIG_FILES = new Set([
  "pytest.ini",
  ".pytest.ini",
  "pytest.toml",
  ".pytest.toml",
  ".coveragerc",
  "conftest.py",
]);
const CONFIG_SECTIONS: Record<string, RegExp> = {
  "pyproject.toml": /^tool\.(pytest|mutmut|coverage)\b/,
  "setup.cfg": /^(tool:pytest|mutmut|coverage:.*)$/,
  "tox.ini": /^(pytest|coverage:.*)$/,
};
const SECTION_HEADER = /^\[{1,2}\s*([\w.:\-" ]+?)\s*\]{1,2}\s*(#.*)?$/;

export interface PySource {
  kind: "test" | "config";
  path: string;
  oldPath?: string;
  status: FileStatus;
  movedTo?: string;
  baseDiscovery?: Discovery;
  headDiscovery?: Discovery;
  base: string | null;
  head: string | null;
  bytes?: Partial<Record<"base" | "head", string>>;
  firstLine: number;
}

interface ProofSnapshot {
  root: string;
  originRoot?: string;
  base: string;
  head?: string;
  paths: readonly string[];
  files: readonly ChangedFile[];
}

export interface PythonWeakening {
  findings: WeakeningFinding[];
  error: VerdictError | null;
}

export interface PythonWeakeningInput {
  root: string;
  originRoot?: string;
  base: string;
  head?: string;
  files: readonly ChangedFile[];
  changedPaths?: readonly string[];
  budget?: RunBudget;
  losses?: AssertionLossProof[];
}

export interface Discovery {
  files: string[];
  classes: string[];
  functions: string[];
  testpaths: string[];
  warning?: string;
  config?: string;
}

export const DEFAULT_DISCOVERY: Discovery = {
  files: ["test_*.py", "*_test.py"],
  classes: ["Test"],
  functions: ["test"],
  testpaths: [],
};

export const PYTEST_CONFIGS = [
  "pytest.toml",
  ".pytest.toml",
  "pytest.ini",
  ".pytest.ini",
  "pyproject.toml",
  "tox.ini",
  "setup.cfg",
];

export function hasPytestConfig(configs: Record<string, string>): boolean {
  return (
    ["pytest.toml", ".pytest.toml", "pytest.ini", ".pytest.ini"].some((name) => name in configs) ||
    /^\s*\[\s*["']?tool["']?\s*\.\s*["']?pytest["']?(?:\s*\.\s*["']?ini_options["']?)?\s*\]/m.test(
      configs["pyproject.toml"] ?? "",
    ) ||
    /^\s*\[\s*pytest\s*\]/m.test(configs["tox.ini"] ?? "") ||
    /^\s*\[\s*tool:pytest\s*\]/m.test(configs["setup.cfg"] ?? "")
  );
}

interface PyTest {
  name: string;
  line: number;
  hash: string;
  assertions: number;
  strict: number;
  loose: number;
  matchers: {
    context: string;
    facts: MatcherFact[];
  };
  skips: string[];
  params: ParamGroup[];
  loss?: {
    context: string;
    assertions: { anchor: number; expression: string }[];
    parameterized: boolean;
  };
}

interface MatcherFact {
  subject: string;
  kind: string;
  position: number | null;
  dependencies: boolean;
  primitive: boolean;
  context: string | null;
  line: number | null;
}

interface ParamGroup {
  group: string;
  rows: ParamRow[] | null;
}

interface ParamRow {
  key: string;
  skips: string[];
}

interface Located {
  file: string;
  test: PyTest;
}

type ScanResult = { key: string; tests: PyTest[] } | { key: string; error: string };

export function isPythonConfig(path: string): boolean {
  const name = basename(path);
  return CONFIG_FILES.has(name) || name in CONFIG_SECTIONS;
}

export function pythonWeakening({
  root,
  originRoot,
  base,
  head,
  files,
  changedPaths,
  budget,
  losses,
}: PythonWeakeningInput): PythonWeakening {
  budget?.check();
  const show = (rev: string, path: string) => git(root, ["show", `${rev}:${path}`], budget);
  const showBytes = (rev: string, path: string) => {
    const result = spawnWithBudget(
      "git",
      ["-C", root, "show", `${rev}:${path}`],
      { encoding: "latin1", maxBuffer: 1 << 28 },
      budget,
    );
    if (result.error || result.status !== 0) {
      throw new GitError(`git show failed: ${result.stderr?.trim() || result.error}`);
    }
    return Buffer.from(result.stdout, "latin1");
  };
  const sources: PySource[] = [];
  const read = (path: string) => (head ? show(head, path) : readFileSync(join(root, path), "utf8"));
  const optional = (load: (path: string) => string) => (path: string) => {
    try {
      return load(path);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return null;
    }
  };
  const configs = (load: (path: string) => string | null) =>
    Object.fromEntries(
      PYTEST_CONFIGS.flatMap((path) => {
        const content = load(path);
        return content === null ? [] : [[path, content]];
      }),
    );
  const configsAt = (rev: string) => {
    const load = optional((path) => show(rev, path));
    try {
      const run = spawnWithBudget(
        "git",
        ["-C", root, "-c", "core.quotePath=false", "cat-file", "--batch"],
        {
          encoding: "latin1",
          input: `${PYTEST_CONFIGS.map((path) => `${rev}:${path}`).join("\n")}\n`,
          maxBuffer: 1 << 28,
        },
        budget,
      );
      if (run.error || run.status !== 0) throw new Error("git cat-file failed");
      let offset = 0;
      const result: Record<string, string> = {};
      for (const path of PYTEST_CONFIGS) {
        const end = run.stdout.indexOf("\n", offset);
        if (end < 0) throw new Error("invalid git cat-file response");
        const header = run.stdout.slice(offset, end);
        offset = end + 1;
        if (header.endsWith(" missing")) continue;
        const match = /^[\da-f]+ blob (\d+)$/.exec(header);
        if (!match) throw new Error("invalid git cat-file response");
        const next = offset + Number(match[1]);
        if (run.stdout[next] !== "\n") throw new Error("invalid git cat-file response");
        result[path] = Buffer.from(run.stdout.slice(offset, next), "latin1").toString("utf8");
        offset = next + 1;
      }
      return result;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return configs(load);
    }
  };
  const python = files.some((file) => file.path.endsWith(".py") || file.oldPath?.endsWith(".py"));
  const baseConfigs = python ? configsAt(base) : {};
  const headConfigs = python ? (head ? configsAt(head) : configs(optional(read))) : {};
  const discovered = python
    ? discover(
        {
          base: baseConfigs,
          head: headConfigs,
        },
        budget,
      )
    : {};
  if (isScannerError(discovered)) return { findings: [], error: discovered };
  const { base: baseDiscovery = DEFAULT_DISCOVERY, head: headDiscovery = DEFAULT_DISCOVERY } =
    discovered;
  const unverified = Boolean(baseDiscovery.warning || headDiscovery.warning);
  const paths = changedPaths ?? computeDiff({ cwd: root, base, head, budget }).changedPaths;
  for (const file of files) {
    const oldPath = file.oldPath ?? file.path;
    const firstLine = file.ranges[0]?.start ?? 1;
    if (isPythonConfig(file.path)) {
      sources.push({
        kind: "config",
        path: file.path,
        status: file.status,
        base: file.status === "A" ? null : show(base, oldPath),
        head: file.status === "D" ? null : read(file.path),
        firstLine,
      });
    }
    const wasTest = file.status !== "A" && isCollected(oldPath, baseDiscovery);
    const nowTest = file.status !== "D" && isCollected(file.path, headDiscovery);
    if (!wasTest && !nowTest) continue;
    if (unverified && !nowTest) continue;
    const movedOut = wasTest && !nowTest && file.status === "R";
    const before = wasTest ? showBytes(base, oldPath) : null;
    const after = nowTest
      ? head
        ? showBytes(head, file.path)
        : readFileSync(join(root, file.path))
      : null;
    sources.push({
      kind: "test",
      path: movedOut ? oldPath : file.path,
      oldPath: wasTest && nowTest ? file.oldPath : undefined,
      status: wasTest && nowTest ? file.status : wasTest ? "D" : "A",
      movedTo: movedOut ? file.path : undefined,
      baseDiscovery,
      headDiscovery,
      base: before?.toString("utf8") ?? null,
      head: after?.toString("utf8") ?? null,
      bytes: {
        base: before?.toString("base64"),
        head: after?.toString("base64"),
      },
      firstLine,
    });
  }
  const warnings = new Map<string, WeakeningFinding>();
  for (const { warning, config } of [baseDiscovery, headDiscovery]) {
    if (!warning || !config) continue;
    warnings.set(warning, {
      rule: "test_parse_failed",
      severity: "warning",
      file: config,
      line: 1,
      test: null,
      detail: warning,
    });
  }
  const result = analyzePython(
    sources,
    [...warnings.values()],
    { root, originRoot, base, head, paths, files },
    budget,
    unverified ? undefined : losses,
  );
  if (!unverified) return result;
  return {
    ...result,
    findings: result.findings.map((finding) =>
      finding.severity === "error" ? { ...finding, severity: "warning" } : finding,
    ),
  };
}

export function isCollected(path: string, discovery: Discovery): boolean {
  if (!path.endsWith(".py") || isPythonConfig(path)) return false;
  const named = discovery.files.some((pattern) =>
    picomatch.isMatch(pattern.includes("/") ? path : basename(path), pattern, { dot: true }),
  );
  const within =
    discovery.testpaths.length === 0 ||
    discovery.testpaths.some((dir) => {
      const prefix = dir.replace(/^\.\//, "").replace(/\/+$/, "");
      return (
        prefix === "" || prefix === "." || picomatch.isMatch(path, `${prefix}/**`, { dot: true })
      );
    });
  return named && within;
}

export function discover(
  sides: Record<string, Record<string, string>>,
  budget?: RunBudget,
): Record<string, Discovery> | VerdictError {
  return runScanner<Record<string, Discovery>>({ configs: sides }, budget);
}

export function analyzePython(
  sources: readonly PySource[],
  extra: readonly WeakeningFinding[] = [],
  proofOrBudget?: ProofSnapshot | RunBudget,
  budget?: RunBudget,
  losses?: AssertionLossProof[],
): PythonWeakening {
  const proof = proofOrBudget instanceof RunBudget ? undefined : proofOrBudget;
  const runBudget = proofOrBudget instanceof RunBudget ? proofOrBudget : budget;
  runBudget?.check();
  const findings = [
    ...extra,
    ...sources.flatMap((source) => (source.kind === "config" ? configFindings(source) : [])),
  ];
  const proven: AssertionLossProof[] | undefined = losses ? [] : undefined;
  const tests = sources.filter((source) => source.kind === "test");
  if (tests.length > 0) {
    const scanned = scan(tests, proof, runBudget, Boolean(proven));
    if ("code" in scanned) return { findings: [], error: scanned };
    findings.push(...testFindings(tests, scanned, proven));
  }
  findings.sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  );
  runBudget?.check();
  if (losses && proven) losses.push(...proven);
  return { findings, error: null };
}

function scan(
  sources: readonly PySource[],
  proof?: ProofSnapshot,
  budget?: RunBudget,
  losses = false,
): Map<string, PyTest[] | string> | VerdictError {
  const files = sources.flatMap((source, index) =>
    (["base", "head"] as const).flatMap((side) => {
      const content = source[side];
      const discovery =
        (side === "base" ? source.baseDiscovery : source.headDiscovery) ?? DEFAULT_DISCOVERY;
      return content === null
        ? []
        : [
            {
              key: `${index}:${side}`,
              path: side === "base" ? (source.oldPath ?? source.path) : source.path,
              source: content,
              bytes: source.bytes?.[side],
              classes: discovery.classes,
              functions: discovery.functions,
            },
          ];
    }),
  );
  const context = proof && {
    ...proof,
    tests: sources.flatMap((source) => [source.path, ...(source.oldPath ? [source.oldPath] : [])]),
  };
  const scanned = runScanner<{ files: ScanResult[] }>({ files, proof: context, losses }, budget);
  if ("code" in scanned) return scanned;
  const results = scanned.files;
  return new Map(
    results.map((result) => [result.key, "error" in result ? result.error : result.tests]),
  );
}

function testFindings(
  sources: readonly PySource[],
  scanned: Map<string, PyTest[] | string>,
  losses?: AssertionLossProof[],
): WeakeningFinding[] {
  const findings: WeakeningFinding[] = [];
  const pairs: [Located, Located][] = [];
  const gone: { source: PySource; located: Located }[] = [];
  const added = new Map<string, Located[]>();

  sources.forEach((source, index) => {
    if (source.status === "D") {
      findings.push({
        rule: "test_file_deleted",
        severity: "error",
        file: source.path,
        line: 1,
        test: null,
        detail: source.movedTo
          ? `test file ${source.path} was moved out of test discovery to ${source.movedTo}`
          : `test file ${source.path} was deleted`,
      });
    }
    const baseTests = scanned.get(`${index}:base`) ?? [];
    const headTests = scanned.get(`${index}:head`) ?? [];
    if (typeof baseTests === "string" || typeof headTests === "string") {
      if (source.status === "D") return;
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
      return;
    }
    const baseFile = source.oldPath ?? source.path;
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
  });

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
    const oldLoss = before.test.loss;
    const newLoss = test.loss;
    if (
      losses &&
      before.test.name === test.name &&
      oldLoss &&
      newLoss &&
      oldLoss.context === newLoss.context &&
      oldLoss.parameterized === newLoss.parameterized &&
      [before.test, test].every(
        (side) =>
          side.skips.length === 0 &&
          side.params.every(
            ({ rows }) => rows && rows.length > 0 && rows.every((row) => row.skips.length === 0),
          ),
      ) &&
      oldLoss.assertions.length > newLoss.assertions.length
    ) {
      let retained = 0;
      for (const assertion of oldLoss.assertions) {
        const next = newLoss.assertions[retained];
        if (next && assertion.anchor === next.anchor && assertion.expression === next.expression) {
          retained++;
        }
      }
      if (retained === newLoss.assertions.length) {
        losses.push({
          baseFile: before.file,
          file,
          language: "py",
          identity: test.name,
          ...(newLoss.parameterized ? { parameterized: true } : {}),
        });
      }
    }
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
        severity: "error",
        file,
        line: test.line,
        test: id,
        detail: `assertions fell from ${before.test.assertions} to ${test.assertions}`,
      });
    }
    const loosening = isDirectLoosening(before, after);
    const directLoosening = loosening?.strength ?? null;
    if (losses && loosening?.sites && before.test.name === test.name) {
      const [first, second] = loosening.sites;
      if (first.line !== null && second.line !== null) {
        losses.push({
          baseFile: before.file,
          file,
          language: "py",
          identity: test.name,
          ...(test.params.length > 0 ? { parameterized: true } : {}),
          loosened: { baseLine: first.line, line: second.line, testLine: test.line },
        });
      }
    }
    if (directLoosening || (test.strict < before.test.strict && test.loose > before.test.loose)) {
      findings.push({
        rule: "assertion_loosened",
        severity: directLoosening === "proven" ? "error" : "warning",
        file,
        line: test.line,
        test: id,
        detail:
          directLoosening === "proven"
            ? "an equality assertion was replaced by a weaker direct check of the same expression; this assumes unchanged pytest setup and may miss changed plugins loaded through test modules, environment or options, dynamic or non-literal declarations, transitive registrations, or entry-point aliases"
            : directLoosening === "possible"
              ? "an equality assertion may have been replaced by a weaker check, but its context or dependencies could not be verified"
              : `strict assertions fell from ${before.test.strict} to ${test.strict} while loose ones rose from ${before.test.loose} to ${test.loose}`,
      });
    }
    if (test.hash !== before.test.hash && test.assertions === 0) {
      findings.push(noAssertions(file, test));
    }
  }
  return findings;
}

function isDirectLoosening(
  before: Located,
  after: Located,
): { strength: "proven" | "possible"; sites?: [MatcherFact, MatcherFact] } | null {
  const tests = [before.test, after.test];
  const certain =
    before.test.matchers.context === after.test.matchers.context &&
    !tests.some(
      (test) =>
        test.skips.length > 0 ||
        test.params.some(
          ({ rows }) => !rows || rows.length === 0 || rows.some((row) => row.skips.length > 0),
        ),
    );
  const bySubject = (facts: MatcherFact[]) => {
    const groups = new Map<string, MatcherFact[]>();
    for (const fact of facts) {
      const group = groups.get(fact.subject);
      if (group) group.push(fact);
      else groups.set(fact.subject, [fact]);
    }
    return groups;
  };
  const old = bySubject(before.test.matchers.facts);
  const current = bySubject(after.test.matchers.facts);
  let possible = false;
  const weaker = (first: MatcherFact, second: MatcherFact) =>
    (first.kind === "equal_truthy" && ["truthy", "not_none"].includes(second.kind)) ||
    (first.kind === "equal_value" && second.kind === "not_none") ||
    (first.kind === "method_equal_truthy" && second.kind === "method_truthy");
  for (const [subject, previous] of old) {
    const next = current.get(subject);
    if (!next) continue;
    if (previous.length !== 1 || next.length !== 1) {
      if (
        previous.some((first) =>
          next.some(
            (second) =>
              weaker(first, second) &&
              ((first.position !== null && first.position === second.position) ||
                (previous.filter((fact) => fact.kind === first.kind).length >
                  next.filter((fact) => fact.kind === first.kind).length &&
                  previous.filter((fact) => fact.kind === second.kind).length <
                    next.filter((fact) => fact.kind === second.kind).length)),
          ),
        )
      )
        possible = true;
      continue;
    }
    const first = previous[0];
    const second = next[0];
    if (!first || !second) continue;
    if (weaker(first, second)) {
      if (
        certain &&
        first.dependencies &&
        second.dependencies &&
        first.primitive &&
        second.primitive &&
        first.context !== null &&
        first.context === second.context &&
        first.position !== null &&
        first.position === second.position
      )
        return { strength: "proven", sites: [first, second] };
      possible = true;
    }
  }
  return possible ? { strength: "possible" } : null;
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
): [ParamRow, ParamRow | undefined][] {
  const pairs: [ParamRow, ParamRow | undefined][] = [];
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

function isScannerError(value: object): value is VerdictError {
  return typeof (value as { code?: unknown }).code === "string";
}

function runScanner<T>(request: unknown, budget?: RunBudget): T | VerdictError {
  const run = spawnWithBudget(
    "python3",
    ["-I", SCANNER],
    { input: JSON.stringify(request), encoding: "utf8", maxBuffer: 1 << 28 },
    budget,
  );
  if (run.error) {
    const missing = (run.error as NodeJS.ErrnoException).code === "ENOENT";
    return {
      code: missing ? "engine_missing" : "engine_failed",
      message: missing
        ? "python3 is not on PATH; sniff needs Python 3.10+ to scan changed Python test files."
        : `sniff_pyscan.py failed to start: ${run.error.message}`,
    };
  }
  if (run.status !== 0) {
    return {
      code: "engine_failed",
      message: `sniff_pyscan.py exited with ${run.status}: ${run.stderr.trim().slice(-500)}`,
    };
  }
  return JSON.parse(run.stdout) as T;
}

function noAssertions(file: string, test: PyTest): WeakeningFinding {
  return {
    rule: "no_assertions",
    severity: "warning",
    file,
    line: test.line,
    test: `${file}::${test.name}`,
    detail: "added or changed test has no assertions",
  };
}

function configFindings(source: PySource): WeakeningFinding[] {
  const finding = (line: number, what: string): WeakeningFinding[] => [
    {
      rule: "test_config_changed",
      severity: "info",
      file: source.path,
      line,
      test: null,
      detail: `${what} changed`,
    },
  ];
  const pattern = CONFIG_SECTIONS[basename(source.path)];
  if (!pattern) return finding(source.firstLine, `test configuration ${source.path}`);
  const before = sections(source.base, pattern);
  const after = sections(source.head, pattern);
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(name)?.text !== after.get(name)?.text) {
      return finding(after.get(name)?.line ?? 1, `[${name}] in ${source.path}`);
    }
  }
  return [];
}

function sections(
  content: string | null,
  pattern: RegExp,
): Map<string, { line: number; text: string }> {
  const result = new Map<string, { line: number; text: string }>();
  let current: { line: number; text: string } | undefined;
  (content ?? "").split(/\r?\n/).forEach((raw, index) => {
    const header = SECTION_HEADER.exec(raw.trim());
    if (header) {
      const name = header[1] ?? "";
      current = pattern.test(name) ? { line: index + 1, text: "" } : undefined;
      if (current) result.set(name, current);
    } else if (current) {
      current.text += `${raw.trimEnd()}\n`;
    }
  });
  for (const section of result.values()) section.text = section.text.trimEnd();
  return result;
}
