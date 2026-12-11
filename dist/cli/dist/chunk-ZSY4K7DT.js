import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  require_picomatch
} from "./chunk-PDPN23NM.js";
import {
  looseningPatterns
} from "./chunk-5ZQLCJ2D.js";
import {
  GitError,
  computeDiff,
  git
} from "./chunk-WNRHLLVE.js";
import {
  BudgetExceeded,
  RunBudget,
  spawnWithBudget
} from "./chunk-EOQEXHLG.js";
import {
  __toESM
} from "./chunk-WX5NAWU6.js";

// ../cli/src/weakening/py.ts
var import_picomatch = __toESM(require_picomatch(), 1);
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
var SCANNER = fileURLToPath(new URL("../../py/sniff_pyscan.py", import.meta.url));
var CONFIG_FILES = /* @__PURE__ */ new Set([
  "pytest.ini",
  ".pytest.ini",
  "pytest.toml",
  ".pytest.toml",
  ".coveragerc",
  "conftest.py"
]);
var CONFIG_SECTIONS = {
  "pyproject.toml": /^tool\.(pytest|mutmut|coverage)\b/,
  "setup.cfg": /^(tool:pytest|mutmut|coverage:.*)$/,
  "tox.ini": /^(pytest|coverage:.*)$/
};
var SECTION_HEADER = /^\[{1,2}\s*([\w.:\-" ]+?)\s*\]{1,2}\s*(#.*)?$/;
var DEFAULT_DISCOVERY = {
  files: ["test_*.py", "*_test.py"],
  classes: ["Test"],
  functions: ["test"],
  testpaths: []
};
var PYTEST_CONFIGS = [
  "pytest.toml",
  ".pytest.toml",
  "pytest.ini",
  ".pytest.ini",
  "pyproject.toml",
  "tox.ini",
  "setup.cfg"
];
function hasPytestConfig(configs) {
  return ["pytest.toml", ".pytest.toml", "pytest.ini", ".pytest.ini"].some((name) => name in configs) || /^\s*\[\s*["']?tool["']?\s*\.\s*["']?pytest["']?(?:\s*\.\s*["']?ini_options["']?)?\s*\]/m.test(
    configs["pyproject.toml"] ?? ""
  ) || /^\s*\[\s*pytest\s*\]/m.test(configs["tox.ini"] ?? "") || /^\s*\[\s*tool:pytest\s*\]/m.test(configs["setup.cfg"] ?? "");
}
function isPythonConfig(path) {
  const name = basename(path);
  return CONFIG_FILES.has(name) || name in CONFIG_SECTIONS;
}
function pythonWeakening({
  root,
  originRoot,
  base,
  head,
  files,
  changedPaths,
  budget,
  losses
}) {
  budget?.check();
  const show = (rev, path) => git(root, ["show", `${rev}:${path}`], budget);
  const showBytes = (rev, path) => {
    const result2 = spawnWithBudget(
      "git",
      ["-C", root, "show", `${rev}:${path}`],
      { encoding: "latin1", maxBuffer: 1 << 28 },
      budget
    );
    if (result2.error || result2.status !== 0) {
      throw new GitError(`git show failed: ${result2.stderr?.trim() || result2.error}`);
    }
    return Buffer.from(result2.stdout, "latin1");
  };
  const sources = [];
  const read = (path) => head ? show(head, path) : readFileSync(join(root, path), "utf8");
  const optional = (load) => (path) => {
    try {
      return load(path);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return null;
    }
  };
  const configs = (load) => Object.fromEntries(
    PYTEST_CONFIGS.flatMap((path) => {
      const content = load(path);
      return content === null ? [] : [[path, content]];
    })
  );
  const configsAt = (rev) => {
    const load = optional((path) => show(rev, path));
    try {
      const run = spawnWithBudget(
        "git",
        ["-C", root, "-c", "core.quotePath=false", "cat-file", "--batch"],
        {
          encoding: "latin1",
          input: `${PYTEST_CONFIGS.map((path) => `${rev}:${path}`).join("\n")}
`,
          maxBuffer: 1 << 28
        },
        budget
      );
      if (run.error || run.status !== 0) throw new Error("git cat-file failed");
      let offset = 0;
      const result2 = {};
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
        result2[path] = Buffer.from(run.stdout.slice(offset, next), "latin1").toString("utf8");
        offset = next + 1;
      }
      return result2;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return configs(load);
    }
  };
  const python = files.some((file) => file.path.endsWith(".py") || file.oldPath?.endsWith(".py"));
  const baseConfigs = python ? configsAt(base) : {};
  const headConfigs = python ? head ? configsAt(head) : configs(optional(read)) : {};
  const discovered = python ? discover(
    {
      base: baseConfigs,
      head: headConfigs
    },
    budget
  ) : {};
  if (isScannerError(discovered)) return { findings: [], error: discovered };
  const { base: baseDiscovery = DEFAULT_DISCOVERY, head: headDiscovery = DEFAULT_DISCOVERY } = discovered;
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
        firstLine
      });
    }
    const wasTest = file.status !== "A" && isCollected(oldPath, baseDiscovery);
    const nowTest = file.status !== "D" && isCollected(file.path, headDiscovery);
    if (!wasTest && !nowTest) continue;
    if (unverified && !nowTest) continue;
    const movedOut = wasTest && !nowTest && file.status === "R";
    const before = wasTest ? showBytes(base, oldPath) : null;
    const after = nowTest ? head ? showBytes(head, file.path) : readFileSync(join(root, file.path)) : null;
    sources.push({
      kind: "test",
      path: movedOut ? oldPath : file.path,
      oldPath: wasTest && nowTest ? file.oldPath : void 0,
      status: wasTest && nowTest ? file.status : wasTest ? "D" : "A",
      movedTo: movedOut ? file.path : void 0,
      baseDiscovery,
      headDiscovery,
      base: before?.toString("utf8") ?? null,
      head: after?.toString("utf8") ?? null,
      bytes: {
        base: before?.toString("base64"),
        head: after?.toString("base64")
      },
      firstLine
    });
  }
  const warnings = /* @__PURE__ */ new Map();
  for (const { warning, config } of [baseDiscovery, headDiscovery]) {
    if (!warning || !config) continue;
    warnings.set(warning, {
      rule: "test_parse_failed",
      severity: "warning",
      file: config,
      line: 1,
      test: null,
      detail: warning
    });
  }
  const result = analyzePython(
    sources,
    [...warnings.values()],
    { root, originRoot, base, head, paths, files },
    budget,
    unverified ? void 0 : losses
  );
  if (!unverified) return result;
  return {
    ...result,
    findings: result.findings.map(
      (finding) => finding.severity === "error" ? { ...finding, severity: "warning" } : finding
    )
  };
}
function isCollected(path, discovery) {
  if (!path.endsWith(".py") || isPythonConfig(path)) return false;
  const named = discovery.files.some(
    (pattern) => import_picomatch.default.isMatch(pattern.includes("/") ? path : basename(path), pattern, { dot: true })
  );
  const within = discovery.testpaths.length === 0 || discovery.testpaths.some((dir) => {
    const prefix = dir.replace(/^\.\//, "").replace(/\/+$/, "");
    return prefix === "" || prefix === "." || import_picomatch.default.isMatch(path, `${prefix}/**`, { dot: true });
  });
  return named && within;
}
function discover(sides, budget) {
  return runScanner({ configs: sides }, budget);
}
function analyzePython(sources, extra = [], proofOrBudget, budget, losses) {
  const proof = proofOrBudget instanceof RunBudget ? void 0 : proofOrBudget;
  const runBudget = proofOrBudget instanceof RunBudget ? proofOrBudget : budget;
  runBudget?.check();
  const findings = [
    ...extra,
    ...sources.flatMap((source) => source.kind === "config" ? configFindings(source) : [])
  ];
  const proven = losses ? [] : void 0;
  const tests = sources.filter((source) => source.kind === "test");
  if (tests.length > 0) {
    const scanned = scan(tests, proof, runBudget, Boolean(proven));
    if ("code" in scanned) return { findings: [], error: scanned };
    findings.push(...testFindings(tests, scanned, proven));
  }
  findings.sort(
    (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
  );
  runBudget?.check();
  if (losses && proven) losses.push(...proven);
  return { findings, error: null };
}
function scan(sources, proof, budget, losses = false) {
  const files = sources.flatMap(
    (source, index) => ["base", "head"].flatMap((side) => {
      const content = source[side];
      const discovery = (side === "base" ? source.baseDiscovery : source.headDiscovery) ?? DEFAULT_DISCOVERY;
      return content === null ? [] : [
        {
          key: `${index}:${side}`,
          path: side === "base" ? source.oldPath ?? source.path : source.path,
          source: content,
          bytes: source.bytes?.[side],
          classes: discovery.classes,
          functions: discovery.functions
        }
      ];
    })
  );
  const context = proof && {
    ...proof,
    tests: sources.flatMap((source) => [source.path, ...source.oldPath ? [source.oldPath] : []])
  };
  const scanned = runScanner({ files, proof: context, losses }, budget);
  if ("code" in scanned) return scanned;
  const results = scanned.files;
  return new Map(
    results.map((result) => [result.key, "error" in result ? result.error : result.tests])
  );
}
function testFindings(sources, scanned, losses) {
  const findings = [];
  const pairs = [];
  const gone = [];
  const added = /* @__PURE__ */ new Map();
  sources.forEach((source, index) => {
    if (source.status === "D") {
      findings.push({
        rule: "test_file_deleted",
        severity: "error",
        file: source.path,
        line: 1,
        test: null,
        detail: source.movedTo ? `test file ${source.path} was moved out of test discovery to ${source.movedTo}` : `test file ${source.path} was deleted`
      });
    }
    const baseTests = scanned.get(`${index}:base`) ?? [];
    const headTests = scanned.get(`${index}:head`) ?? [];
    if (typeof baseTests === "string" || typeof headTests === "string") {
      if (source.status === "D") return;
      const failed = [
        typeof baseTests === "string" ? `base: ${baseTests}` : null,
        typeof headTests === "string" ? `head: ${headTests}` : null
      ].filter((reason) => reason !== null);
      const count = typeof baseTests === "string" ? null : baseTests.length;
      findings.push({
        rule: "test_parse_failed",
        severity: "warning",
        file: source.path,
        line: 1,
        test: null,
        detail: `could not parse ${failed.join("; ")}; ${count === null ? "its tests" : `${count} base test${count === 1 ? "" : "s"}`} could not be verified`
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
        added.set(test.hash, [...added.get(test.hash) ?? [], located]);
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
        detail: `test ${located.test.name} was removed and not moved to another changed test file`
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
    if (losses && before.test.name === test.name && oldLoss && newLoss && oldLoss.context === newLoss.context && oldLoss.parameterized === newLoss.parameterized && [before.test, test].every(
      (side) => side.skips.length === 0 && side.params.every(
        ({ rows }) => rows && rows.length > 0 && rows.every((row) => row.skips.length === 0)
      )
    ) && oldLoss.assertions.length > newLoss.assertions.length) {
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
          ...newLoss.parameterized ? { parameterized: true } : {}
        });
      }
    }
    const id = `${file}::${test.name}`;
    const skipped = (skips, what, target) => {
      if (skips.length === 0) return;
      findings.push({
        rule: "test_skipped",
        severity: "error",
        file,
        line: test.line,
        test: target,
        detail: `${what} is newly skipped by ${[...new Set(skips)].join(", ")}`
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
          detail: `parameter row [${old.key}] of ${test.name} was removed`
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
        detail: `assertions fell from ${before.test.assertions} to ${test.assertions}`
      });
    }
    const directLoosening = isDirectLoosening(before, after);
    if (directLoosening || test.strict < before.test.strict && test.loose > before.test.loose) {
      findings.push({
        rule: "assertion_loosened",
        severity: directLoosening === "proven" ? "error" : "warning",
        file,
        line: test.line,
        test: id,
        detail: directLoosening === "proven" ? "an equality assertion was replaced by a weaker direct check of the same expression; this assumes unchanged pytest setup and may miss changed plugins loaded through test modules, environment or options, dynamic or non-literal declarations, transitive registrations, or entry-point aliases" : directLoosening === "possible" ? "an equality assertion may have been replaced by a weaker check, but its context or dependencies could not be verified" : `strict assertions fell from ${before.test.strict} to ${test.strict} while loose ones rose from ${before.test.loose} to ${test.loose}`
      });
    } else {
      const patterns = looseningPatterns(before.test.patterns ?? [], test.patterns ?? []);
      if (patterns.length > 0) {
        findings.push({
          rule: "assertion_loosened",
          severity: "warning",
          file,
          line: test.line,
          test: id,
          detail: patterns.join("; ")
        });
      }
    }
    if (test.hash !== before.test.hash && test.assertions === 0) {
      findings.push(noAssertions(file, test));
    }
  }
  return findings;
}
function isDirectLoosening(before, after) {
  const tests = [before.test, after.test];
  const certain = before.test.matchers.context === after.test.matchers.context && !tests.some(
    (test) => test.skips.length > 0 || test.params.some(
      ({ rows }) => !rows || rows.length === 0 || rows.some((row) => row.skips.length > 0)
    )
  );
  const bySubject = (facts) => {
    const groups = /* @__PURE__ */ new Map();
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
  const weaker = (first, second) => first.kind === "equal_truthy" && ["truthy", "not_none"].includes(second.kind) || first.kind === "equal_value" && second.kind === "not_none" || first.kind === "method_equal_truthy" && second.kind === "method_truthy";
  for (const [subject, previous] of old) {
    const next = current.get(subject);
    if (!next) continue;
    if (previous.length !== 1 || next.length !== 1) {
      if (previous.some(
        (first2) => next.some(
          (second2) => weaker(first2, second2) && (first2.position !== null && first2.position === second2.position || previous.filter((fact) => fact.kind === first2.kind).length > next.filter((fact) => fact.kind === first2.kind).length && previous.filter((fact) => fact.kind === second2.kind).length < next.filter((fact) => fact.kind === second2.kind).length)
        )
      ))
        possible = true;
      continue;
    }
    const first = previous[0];
    const second = next[0];
    if (!first || !second) continue;
    if (weaker(first, second)) {
      if (certain && first.dependencies && second.dependencies && first.context !== null && first.context === second.context && first.position !== null && first.position === second.position)
        return "proven";
      possible = true;
    }
  }
  return possible ? "possible" : null;
}
function newItems(before, after) {
  const remaining = [...before];
  return after.filter((item) => {
    const at = remaining.indexOf(item);
    if (at === -1) return true;
    remaining.splice(at, 1);
    return false;
  });
}
function pairRows(before, after) {
  const pairs = [];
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
function isScannerError(value) {
  return typeof value.code === "string";
}
function runScanner(request, budget) {
  const run = spawnWithBudget(
    "python3",
    ["-I", SCANNER],
    { input: JSON.stringify(request), encoding: "utf8", maxBuffer: 1 << 28 },
    budget
  );
  if (run.error) {
    const missing = run.error.code === "ENOENT";
    return {
      code: missing ? "engine_missing" : "engine_failed",
      message: missing ? "python3 is not on PATH; sniff needs Python 3.10+ to scan changed Python test files." : `sniff_pyscan.py failed to start: ${run.error.message}`
    };
  }
  if (run.status !== 0) {
    return {
      code: "engine_failed",
      message: `sniff_pyscan.py exited with ${run.status}: ${run.stderr.trim().slice(-500)}`
    };
  }
  return JSON.parse(run.stdout);
}
function noAssertions(file, test) {
  return {
    rule: "no_assertions",
    severity: "warning",
    file,
    line: test.line,
    test: `${file}::${test.name}`,
    detail: "added or changed test has no assertions"
  };
}
function configFindings(source) {
  const finding = (line, what) => [
    {
      rule: "test_config_changed",
      severity: "info",
      file: source.path,
      line,
      test: null,
      detail: `${what} changed`
    }
  ];
  const pattern = CONFIG_SECTIONS[basename(source.path)];
  if (!pattern) return finding(source.firstLine, `test configuration ${source.path}`);
  const before = sections(source.base, pattern);
  const after = sections(source.head, pattern);
  for (const name of /* @__PURE__ */ new Set([...before.keys(), ...after.keys()])) {
    if (before.get(name)?.text !== after.get(name)?.text) {
      return finding(after.get(name)?.line ?? 1, `[${name}] in ${source.path}`);
    }
  }
  return [];
}
function sections(content, pattern) {
  const result = /* @__PURE__ */ new Map();
  let current;
  (content ?? "").split(/\r?\n/).forEach((raw, index) => {
    const header = SECTION_HEADER.exec(raw.trim());
    if (header) {
      const name = header[1] ?? "";
      current = pattern.test(name) ? { line: index + 1, text: "" } : void 0;
      if (current) result.set(name, current);
    } else if (current) {
      current.text += `${raw.trimEnd()}
`;
    }
  });
  for (const section of result.values()) section.text = section.text.trimEnd();
  return result;
}

export {
  PYTEST_CONFIGS,
  hasPytestConfig,
  isPythonConfig,
  pythonWeakening,
  isCollected,
  discover
};
