import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import picomatch from "picomatch";
import { type ChangedFile, computeDiff, type FileStatus, git } from "../diff.js";
import type { VerdictError, WeakeningFinding } from "../verdict.js";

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
  firstLine: number;
  otherChanges?: "python" | "environment" | "unknown";
}

export interface PythonWeakening {
  findings: WeakeningFinding[];
  error: VerdictError | null;
}

export interface PythonWeakeningInput {
  root: string;
  base: string;
  head?: string;
  files: readonly ChangedFile[];
  changedPaths?: readonly string[];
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
}

interface MatcherFact {
  subject: string;
  kind: string;
  position: number | null;
  dependencies: boolean;
  independent: boolean;
  local: boolean;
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
  otherChanges?: "python" | "environment" | "unknown";
}

type ScanResult = { key: string; tests: PyTest[] } | { key: string; error: string };

export function isPythonConfig(path: string): boolean {
  const name = basename(path);
  return CONFIG_FILES.has(name) || name in CONFIG_SECTIONS;
}

export function pythonWeakening({
  root,
  base,
  head,
  files,
  changedPaths,
}: PythonWeakeningInput): PythonWeakening {
  const show = (rev: string, path: string) => git(root, ["show", `${rev}:${path}`]);
  const sources: PySource[] = [];
  const read = (path: string) => (head ? show(head, path) : readFileSync(join(root, path), "utf8"));
  const optional = (load: (path: string) => string) => (path: string) => {
    try {
      return load(path);
    } catch {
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
  const python = files.some((file) => file.path.endsWith(".py") || file.oldPath?.endsWith(".py"));
  const baseConfigs = python ? configs(optional((path) => show(base, path))) : {};
  const headConfigs = python ? configs(optional(read)) : {};
  const discovered = python
    ? discover({
        base: baseConfigs,
        head: headConfigs,
      })
    : {};
  if (isScannerError(discovered)) return { findings: [], error: discovered };
  const { base: baseDiscovery = DEFAULT_DISCOVERY, head: headDiscovery = DEFAULT_DISCOVERY } =
    discovered;
  const unverified = Boolean(baseDiscovery.warning || headDiscovery.warning);
  const paths = changedPaths ?? computeDiff({ cwd: root, base, head }).changedPaths;
  const represented = new Set(
    files.flatMap((entry) => [entry.path, ...(entry.oldPath ? [entry.oldPath] : [])]),
  );
  const noConfig =
    !hasPytestConfig(baseConfigs) &&
    !hasPytestConfig(headConfigs) &&
    !["PYTEST_PLUGINS", "PYTEST_ADDOPTS", "PYTHONPATH", "PYTHONHOME"].some(
      (name) => process.env[name],
    );
  const isolatedDirectories = new Map<string, boolean>();
  const isolated = (path: string) => {
    const directories = path.split("/").slice(0, -1);
    const directory = directories.join("/");
    const cached = isolatedDirectories.get(directory);
    if (cached !== undefined) return cached;
    const setupFiles = ["conftest.py", "__init__.py", "sitecustomize.py", "usercustomize.py"];
    for (let index = 0; index < directories.length; index++) {
      const prefix = directories.slice(0, index + 1).join("/");
      setupFiles.push(`${prefix}/conftest.py`, `${prefix}/__init__.py`);
    }
    const result = setupFiles.every(
      (name) =>
        optional((item) => show(base, item))(name) === null && optional(read)(name) === null,
    );
    isolatedDirectories.set(directory, result);
    return result;
  };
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
    const others = paths.filter((path) => path !== file.path);
    const independentFiles =
      others.length > 0 &&
      noConfig &&
      others.every(
        (path) =>
          path.endsWith(".py") &&
          !isPythonConfig(path) &&
          !["__init__.py", "sitecustomize.py", "usercustomize.py"].includes(basename(path)) &&
          !basename(path).startsWith("pytest_") &&
          !isCollected(path, baseDiscovery) &&
          !isCollected(path, headDiscovery) &&
          represented.has(path),
      ) &&
      isolated(file.path);
    const environment = noConfig && isolated(file.path);
    sources.push({
      kind: "test",
      path: movedOut ? oldPath : file.path,
      oldPath: wasTest && nowTest ? file.oldPath : undefined,
      status: wasTest && nowTest ? file.status : wasTest ? "D" : "A",
      movedTo: movedOut ? file.path : undefined,
      baseDiscovery,
      headDiscovery,
      base: wasTest ? show(base, oldPath) : null,
      head: nowTest ? read(file.path) : null,
      firstLine,
      otherChanges:
        oldPath !== file.path
          ? "unknown"
          : others.length === 0
            ? environment
              ? undefined
              : "environment"
            : independentFiles
              ? "python"
              : "unknown",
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
  const result = analyzePython(sources, [...warnings.values()]);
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
): Record<string, Discovery> | VerdictError {
  return runScanner<Record<string, Discovery>>({ configs: sides });
}

export function analyzePython(
  sources: readonly PySource[],
  extra: readonly WeakeningFinding[] = [],
): PythonWeakening {
  const findings = [
    ...extra,
    ...sources.flatMap((source) => (source.kind === "config" ? configFindings(source) : [])),
  ];
  const tests = sources.filter((source) => source.kind === "test");
  if (tests.length > 0) {
    const scanned = scan(tests);
    if ("code" in scanned) return { findings: [], error: scanned };
    findings.push(...testFindings(tests, scanned));
  }
  findings.sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  );
  return { findings, error: null };
}

function scan(sources: readonly PySource[]): Map<string, PyTest[] | string> | VerdictError {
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
              source: content,
              classes: discovery.classes,
              functions: discovery.functions,
            },
          ];
    }),
  );
  const scanned = runScanner<{ files: ScanResult[] }>({ files });
  if ("code" in scanned) return scanned;
  const results = scanned.files;
  return new Map(
    results.map((result) => [result.key, "error" in result ? result.error : result.tests]),
  );
}

function testFindings(
  sources: readonly PySource[],
  scanned: Map<string, PyTest[] | string>,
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
      const located = { file: source.path, test, otherChanges: source.otherChanges };
      if (old) {
        pairs.push([{ file: baseFile, test: old, otherChanges: source.otherChanges }, located]);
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
    const directLoosening = isDirectLoosening(before, after);
    if (directLoosening || (test.strict < before.test.strict && test.loose > before.test.loose)) {
      findings.push({
        rule: "assertion_loosened",
        severity: directLoosening === "proven" ? "error" : "warning",
        file,
        line: test.line,
        test: id,
        detail:
          directLoosening === "proven"
            ? "an equality assertion was replaced by a weaker direct check of the same expression"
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

function isDirectLoosening(before: Located, after: Located): "proven" | "possible" | null {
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
        before.otherChanges !== "unknown" &&
        after.otherChanges !== "unknown" &&
        ((!before.otherChanges && !after.otherChanges) ||
          (before.otherChanges !== "environment" &&
            after.otherChanges !== "environment" &&
            first.independent &&
            second.independent) ||
          (before.otherChanges !== "python" &&
            after.otherChanges !== "python" &&
            first.local &&
            second.local)) &&
        first.dependencies &&
        second.dependencies &&
        first.position !== null &&
        first.position === second.position
      )
        return "proven";
      possible = true;
    }
  }
  return possible ? "possible" : null;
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

function runScanner<T>(request: unknown): T | VerdictError {
  const run = spawnSync("python3", ["-I", SCANNER], {
    input: JSON.stringify(request),
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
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
