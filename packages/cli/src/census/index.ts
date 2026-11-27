import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { Classification } from "../classify.js";
import type { ChangedFile } from "../diff.js";
import {
  ASSERTION_CONTRACT,
  type Census,
  type VerdictError,
  type WeakeningFinding,
} from "../verdict.js";
import { hasPytestConfig, PYTEST_CONFIGS } from "../weakening/py.js";
import { type Workspace, withCensusWorkspace } from "../workspace.js";
import { compareCensus } from "./compare.js";
import { runJsCensus } from "./js.js";
import { runPytestCensus } from "./pytest.js";
import type { CensusRun } from "./types.js";

type Classifier = (path: string) => Classification | undefined;
type Runner = "vitest" | "jest" | "pytest";

export interface CensusOptions {
  root: string;
  cwd: string;
  base: string;
  head: string;
  workingTree: boolean;
  files: readonly ChangedFile[];
  classifyBase: Classifier;
  classifyHead: Classifier;
}

export interface CensusResult {
  census: Census;
  findings: WeakeningFinding[];
  error: VerdictError | null;
}

export function runCensus(options: CensusOptions): CensusResult | undefined {
  const baseFiles = new Set<string>();
  const headFiles = new Set<string>();
  for (const file of options.files) {
    const before = file.oldPath ?? file.path;
    if (file.status !== "A" && options.classifyBase(before)?.role === "test") baseFiles.add(before);
    if (file.status !== "D" && options.classifyHead(file.path)?.role === "test")
      headFiles.add(file.path);
  }
  if (baseFiles.size === 0 && headFiles.size === 0) return undefined;

  return withCensusWorkspace(options.root, options.cwd, options.base, false, (baseAt) =>
    withCensusWorkspace(options.root, options.cwd, options.head, options.workingTree, (headAt) => {
      const { evidence: base, consideredFiles: baseConsidered } = runSide(
        baseAt,
        [...baseFiles],
        options.root,
      );
      const { evidence: head, consideredFiles: headConsidered } = runSide(
        headAt,
        [...headFiles],
        options.root,
      );
      const fixtureChanged = options.files.some((changed) =>
        [changed.oldPath ?? changed.path, changed.path].some(
          (path) => path.split("/").at(-1) === "conftest.py",
        ),
      );
      if (
        base.state === "ok" &&
        head.state === "ok" &&
        !baseConsidered.size &&
        !headConsidered.size &&
        !fixtureChanged
      )
        return undefined;
      const census: Census = {
        assertionContract: ASSERTION_CONTRACT,
        base,
        head,
      };
      const findings: WeakeningFinding[] = [];
      let error: VerdictError | null = null;
      const file = [...headFiles, ...baseFiles][0] ?? ".";
      if (base.state !== "ok") {
        const message = `Base test census could not be verified: ${base.reason ?? "the test run was incomplete"}`;
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file,
          line: 1,
          test: null,
          detail: message,
        });
        error = { code: "census_unverified", message };
      }
      if (head.state === "unverified" || head.unverified?.length) {
        const message = `Head test census could not be verified: ${head.unverified?.join("; ") || head.reason || "the test run was incomplete"}`;
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file,
          line: 1,
          test: null,
          detail: message,
        });
        error ??= { code: "census_unverified", message };
      }
      if (head.state === "failed") {
        error = {
          code: "test_failed",
          message: `Head tests failed: ${head.reason ?? "see the test results"}`,
        };
      }
      if (base.state === "ok" && head.state === "ok") {
        for (const changed of options.files) {
          const before = changed.oldPath ?? changed.path;
          const isBaseTest = baseFiles.has(before);
          const isHeadTest = headFiles.has(changed.path);
          if (!isBaseTest && !isHeadTest) continue;
          const fixture = [before, changed.path].some(
            (path) => path.split("/").at(-1) === "conftest.py",
          );
          const noTests =
            !base.tests.some((test) => test.file === before) &&
            !head.tests.some((test) => test.file === changed.path);
          const considered = baseConsidered.has(before) || headConsidered.has(changed.path);
          if (!fixture && (!noTests || !considered)) continue;
          const message = fixture
            ? "A changed pytest fixture can affect unchanged test files outside the census scope."
            : "The affected file contained no observed tests on either side; its effect on other files is unknown.";
          findings.push({
            rule: "census_unverified",
            severity: "warning",
            file: changed.path,
            line: 1,
            test: null,
            detail: message,
          });
          error ??= { code: "census_unverified", message };
        }
      }
      if (base.state === "ok" && head.state === "ok") {
        const compared = compareCensus(base, head, options.files);
        findings.push(...compared);
        if (compared.some((finding) => finding.rule === "census_unverified")) {
          error = {
            code: "census_unverified",
            message: "Test identities could not be paired reliably.",
          };
        }
      } else if (base.state === "ok" && head.focused.length > 0) {
        findings.push(
          ...compareCensus({ ...base, tests: [] }, { ...head, tests: [] }, options.files),
        );
      }
      return { census, findings, error };
    }),
  );
}

function runSide(
  at: Workspace,
  files: string[],
  originRoot: string,
): { evidence: CensusRun; consideredFiles: Set<string> } {
  const result: CensusRun = { tests: [], focused: [], state: "ok", reason: null };
  const consideredFiles = new Set<string>();
  const groups = new Map<string, { runner: Runner; cwd: string; files: string[] }>();
  const reasons: string[] = [];
  const mark = (state: CensusRun["state"], reason: string) => {
    if (state === "failed" || result.state === "ok") result.state = state;
    if (state === "unverified") {
      result.unverified ??= [];
      result.unverified.push(reason);
    }
    reasons.push(reason);
  };
  for (const file of files.sort()) {
    const project = findProject(at, file);
    if (typeof project === "string") {
      mark("unverified", project);
      continue;
    }
    const key = `${project.runner}\0${project.cwd}`;
    const group = groups.get(key) ?? { ...project, files: [] };
    group.files.push(file);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    let run: CensusRun;
    try {
      const request = { root: at.root, cwd: group.cwd, files: group.files, originRoot };
      run =
        group.runner === "pytest"
          ? runPytestCensus(request)
          : runJsCensus({ ...request, runner: group.runner });
      const observed =
        group.runner === "pytest"
          ? (run as CensusRun & { consideredFiles?: string[] }).consideredFiles
          : group.files;
      for (const file of observed ?? []) consideredFiles.add(file);
    } catch (error) {
      mark("unverified", `${group.runner}: ${(error as Error).message}`);
      continue;
    }
    result.tests.push(...run.tests.map((test) => ({ ...test, runner: group.runner })));
    result.focused.push(...run.focused.map((focus) => ({ ...focus, runner: group.runner })));
    if (run.state !== "ok") mark(run.state, `${group.runner}: ${run.reason ?? "incomplete run"}`);
    else if (run.reason) reasons.push(`${group.runner}: ${run.reason}`);
  }
  result.reason = reasons.length ? reasons.join("; ") : null;
  return { evidence: result, consideredFiles };
}

function findProject(at: Workspace, file: string): { runner: Runner; cwd: string } | string {
  const absolute = join(at.root, file);
  let dir = dirname(absolute);
  const isPython = file.endsWith(".py");
  while (inside(at.root, dir)) {
    if (isPython) {
      const configs = Object.fromEntries(
        PYTEST_CONFIGS.flatMap((name) => {
          const path = join(dir, name);
          return existsSync(path) ? [[name, readFileSync(path, "utf8")]] : [];
        }),
      );
      if (hasPytestConfig(configs)) {
        return { runner: "pytest", cwd: dir };
      }
    } else {
      const packagePath = join(dir, "package.json");
      let pkg: Record<string, unknown> = {};
      if (existsSync(packagePath)) {
        try {
          const value: unknown = JSON.parse(readFileSync(packagePath, "utf8"));
          if (!value || typeof value !== "object" || Array.isArray(value))
            throw new Error("not an object");
          pkg = value as Record<string, unknown>;
        } catch {
          return `Cannot read ${relative(at.root, packagePath)} to select a test runner.`;
        }
      }
      const configs = (name: string) =>
        ["js", "ts", "mjs", "cjs", "mts", "cts", "json"].some((ext) =>
          existsSync(join(dir, `${name}.config.${ext}`)),
        );
      const hasVitestConfig = configs("vitest");
      const hasJestConfig = configs("jest") || Boolean(pkg.jest);
      const scripts =
        pkg.scripts && typeof pkg.scripts === "object"
          ? (pkg.scripts as Record<string, unknown>)
          : {};
      const script = typeof scripts.test === "string" ? scripts.test : "";
      const deps = {
        ...(pkg.dependencies as object | undefined),
        ...(pkg.devDependencies as object | undefined),
      };
      const hasVitest = hasVitestConfig || /\bvitest\b/.test(script) || "vitest" in deps;
      const hasJest = hasJestConfig || /\bjest\b/.test(script) || "jest" in deps;
      if (hasVitest && !hasJest) return { runner: "vitest", cwd: dir };
      if (hasJest && !hasVitest) return { runner: "jest", cwd: dir };
      if (hasVitest && hasJest) {
        if (hasVitestConfig !== hasJestConfig)
          return { runner: hasVitestConfig ? "vitest" : "jest", cwd: dir };
        const scriptVitest = /\bvitest\b/.test(script);
        const scriptJest = /\bjest\b/.test(script);
        if (scriptVitest !== scriptJest)
          return { runner: scriptVitest ? "vitest" : "jest", cwd: dir };
        return `Cannot choose Vitest or Jest for ${file}; the project declares both.`;
      }
    }
    if (dir === at.root) break;
    dir = dirname(dir);
  }
  if (isPython) return { runner: "pytest", cwd: inside(at.cwd, absolute) ? at.cwd : at.root };
  return `Cannot identify a Vitest or Jest project for ${file}.`;
}

function inside(root: string, path: string): boolean {
  const local = relative(root, path);
  return local === "" || (local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local));
}
