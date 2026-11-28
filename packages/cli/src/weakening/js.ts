import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse as parsePath,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { format } from "node:util";
import { type ParserPlugin, parse } from "@babel/parser";
import type {
  CallExpression,
  Node,
  OptionalCallExpression,
  TemplateLiteral,
  VariableDeclarator,
} from "@babel/types";
import { BudgetExceeded, RunBudget, spawnWithBudget } from "../budget.js";
import type { Classification } from "../classify.js";
import { type ChangedFile, type Diff, git } from "../diff.js";
import type { WeakeningFinding } from "../verdict.js";
import type { AssertionLossProof } from "./assertion-loss.js";

export interface TestFileVersions {
  path: string;
  base: string | null;
  head: string | null;
  basePath?: string;
}

export interface CensusFacts {
  tests: readonly {
    identity: string | null;
    registration: { startLine: number; endLine: number } | null;
    unsupported: boolean;
  }[];
  unknownRegistrations: boolean;
  collectionUnsupported: boolean;
  onlyAfterAllUnsupported: boolean;
  sourceWrites: readonly string[] | null;
}

type ModuleLookup = (
  from: string,
  specifier: string,
  side: "base" | "head",
) => { path: string; source: string } | null;

type ProofLookup = (
  from: string,
  specifier: string,
  side: "base" | "head",
  mode: "import" | "require",
  loss?: boolean,
) => { path: string; source: string } | "external" | null;

type ProofConfigLookup = (path: string, side: "base" | "head") => string | null;

interface Block {
  id: string;
  proofTitle: string | null;
  proofRegistration?: string;
  registration?: { startLine: number; endLine: number };
  registrationKey?: string;
  suiteCallback?: Fn;
  line: number;
  parent: Block | null;
  suite: boolean;
  skip: string | null;
  skipMayRun?: boolean;
  callbackUnknown?: boolean;
  unverified?: string[];
  pairingUnknown?: boolean;
  groupLoss?: { before: number; after: number };
  rowValue?: string | null;
  rowIndex?: number;
  rowGroup?: number;
  rowKind?: string;
  rowTitleUnknown?: boolean;
  rowIdentityUnknown?: boolean;
  conditional?: boolean;
  indirect?: boolean;
  only: string | null;
  each: { label: string; rows: number | null; signature: string | null } | null;
}

interface ProofToken {
  start: number;
  end: number;
  text: string;
}

interface Counts {
  assertions: number;
  strict: number;
  loose: number;
  unverified: Set<string>;
  imports: Map<string, string>;
  indirect: boolean;
  proofTokens: ProofToken[];
  proofBody: Node | null;
  proofContext: string | null;
  lossContext: string | null;
  proofWrites: boolean;
  lossMatchers: Node[];
  lossSafe: boolean;
  opaqueMatchers: { target: string; signature: string; node: Node; chaiBoolean?: boolean }[];
  matchers: {
    target: string;
    signature: string;
    context: string;
    subjectText: string | null;
    node: Node;
    name: string;
    arguments: number;
    expected: string | null;
    primitive: boolean;
    objectExpected: boolean;
    positiveInteger: boolean;
    defined: boolean;
    truthy: boolean | null;
    throwExpectation: "any" | "specific" | "unknown" | null;
  }[];
}

interface AssertionBindings {
  expect: Set<string>;
  assert: Set<string>;
  nodeAssert: Set<string>;
  assertFunctions: Map<string, string>;
}

interface TableMutation {
  at: number;
  topLevel: boolean;
  append: Node[] | null;
}

interface TestCase {
  id: string;
  title: string;
  line: number;
  callback?: Fn | null;
  body: string | null;
  counts: Counts | null;
  chain: Block[];
  virtual?: boolean;
  conditional?: boolean;
  parameterized?: {
    group: number;
    template: string;
    title: string;
    block: Block;
    body: string | null;
  };
}

interface GeneratedRegistration {
  signature: string;
  rows: GeneratedRow[] | null;
  title: string | null;
  scope: string;
  skip: string | null;
  skipMayRun: boolean;
}

interface GeneratedRow {
  title: string | null;
  value: string | null;
  index: number;
}

interface LocalBinding {
  scope: Node;
  initializer: Node | null;
  source: string[] | null;
}

interface Suite {
  blocks: Block[];
  tests: TestCase[];
  conditionalGroups: { line: number; branches: [TestCase[], TestCase[]] }[];
  wrapperLine: number | null;
  generatedLine: number | null;
  conditionalLine: number | null;
  generated: GeneratedRegistration[];
  unresolvedRunnerLine: number | null;
  unknownRegistrations: boolean;
}

type Scan =
  | {
      suite: Suite;
      program: Node;
      testBodies: Set<Node>;
      suiteCallbacks: WeakSet<Node>;
      functions: Map<string, Fn | null>;
    }
  | { error: string };

interface Api {
  suite: boolean;
  skip: string | null;
  skipMayRun?: boolean;
  only: string | null;
  each: Block["each"];
}

type Fn = Extract<
  Node,
  { type: "ArrowFunctionExpression" | "FunctionExpression" | "FunctionDeclaration" }
>;

const TEST_FUNCTIONS = new Set(["it", "test", "xit", "xtest", "fit"]);
const SUITE_FUNCTIONS = new Set(["describe", "suite", "xdescribe", "fdescribe"]);
const MODIFIERS = new Set([
  "skip",
  "only",
  "todo",
  "skipIf",
  "runIf",
  "each",
  "for",
  "concurrent",
  "sequential",
  "fails",
  "failing",
  "shuffle",
]);
const STRICT_MATCHERS = new Set(["toBe", "toEqual", "toStrictEqual", "toHaveBeenCalledWith"]);
const LOOSE_MATCHERS = new Set(["toBeDefined", "toBeTruthy", "toBeFalsy", "toHaveBeenCalled"]);
const THROW_MATCHERS = new Set(["toThrow", "toThrowError"]);
const BUILTIN_ERROR_CLASSES = new Set([
  "Error",
  "AggregateError",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);
const SYNCHRONOUS_MATCHERS = new Set([
  ...STRICT_MATCHERS,
  ...LOOSE_MATCHERS,
  ...THROW_MATCHERS,
  "toMatchObject",
  "toHaveBeenCalledTimes",
  "toHaveReturned",
  "toHaveReturnedTimes",
  "toHaveReturnedWith",
  "toBeNull",
  "toBeUndefined",
  "toBeNaN",
]);
const LOSS_MATCHERS = new Set([
  ...SYNCHRONOUS_MATCHERS,
  "toBeCloseTo",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "toContain",
  "toContainEqual",
  "toHaveLength",
  "toHaveProperty",
  "toMatch",
  "toHaveBeenCalledWith",
  "toHaveBeenLastCalledWith",
  "toHaveBeenNthCalledWith",
  "toHaveLastReturnedWith",
  "toHaveNthReturnedWith",
]);
const CONTEXT_ASSERTIONS = new Set([
  "assert",
  "is",
  "not",
  "deepEqual",
  "notDeepEqual",
  "like",
  "true",
  "false",
  "truthy",
  "falsy",
  "throws",
  "throwsAsync",
  "notThrows",
  "notThrowsAsync",
  "regex",
  "notRegex",
  "snapshot",
]);
const CONFIG_FILE =
  /^\.?(?:jest\.config|vitest\.config|vitest\.workspace|stryker\.config|stryker\.conf)\.(?:[cm]?[jt]s|json)$/;
const MODULE_FILE = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/;
const TS_CONFIG = /^(?:tsconfig|jsconfig)(?:\.[^.]+)*\.json$/;
const LOADER_CONFIG =
  /^(?:(?:vite|vitest|jest|webpack|rollup|babel|next|astro|rspack|rsbuild|esbuild|tsup)\.config\.|vitest\.workspace\.)/;
const isProofConfig = (name: string) =>
  name === "package.json" ||
  TS_CONFIG.test(name) ||
  LOADER_CONFIG.test(name) ||
  name === ".babelrc";
const CONFIG_VERBS = { A: "added", M: "modified", D: "deleted", R: "renamed" } as const;
const SKIPPED_KEYS = new Set([
  "loc",
  "extra",
  "range",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);
const RUNNERS = new Set(["vitest", "@jest/globals", "node:test", "bun:test", "mocha"]);
const NODE_ASSERT = new Set(["assert", "assert/strict", "node:assert", "node:assert/strict"]);
const NODE_ASSERT_FUNCTIONS = new Set([
  "ok",
  "equal",
  "notEqual",
  "strictEqual",
  "notStrictEqual",
  "deepEqual",
  "notDeepEqual",
  "deepStrictEqual",
  "notDeepStrictEqual",
  "throws",
  "doesNotThrow",
  "rejects",
  "doesNotReject",
  "fail",
]);
const CALLBACK_METHODS = new Set([
  "forEach",
  "map",
  "flatMap",
  "filter",
  "some",
  "every",
  "find",
  "findIndex",
  "reduce",
  "reduceRight",
]);
const MUTATING_ARRAY_METHODS = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
]);
const CHAI_TERMINALS = new Set([
  "true",
  "false",
  "null",
  "undefined",
  "ok",
  "empty",
  "exist",
  "NaN",
]);

export function jsWeakening(
  diff: Diff,
  classify: (path: string) => Classification | undefined,
  workingTree: boolean,
  budget?: RunBudget,
  supervisedGroup?: number,
  losses?: AssertionLossProof[],
  runnerIdentity?: {
    base: Readonly<Record<string, boolean>>;
    head: Readonly<Record<string, boolean>>;
  },
): WeakeningFinding[] {
  budget?.check();
  const gitBudget = supervisedGroup ? undefined : budget;
  const isJsTest = (path: string | undefined): path is string => {
    const kind = path === undefined ? undefined : classify(path);
    return kind?.role === "test" && kind.language !== "py";
  };
  const physicalRoot = realpathSync(diff.root);
  const readTestSource = (path: string, side: "base" | "head"): string | null => {
    try {
      if (side === "head" && workingTree) {
        const actual = realpathSync(join(physicalRoot, path));
        return actual === join(physicalRoot, path) ? readFileSync(actual, "utf8") : null;
      }
      const revision = side === "base" ? diff.base : diff.head;
      const entry = git(
        diff.root,
        ["ls-tree", "-z", revision, "--", `:(literal)${path}`],
        gitBudget,
      );
      if (!entry.startsWith("100644 blob ") && !entry.startsWith("100755 blob ")) return null;
      return git(diff.root, ["show", `${revision}:${path}`], gitBudget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return null;
    }
  };
  const files: TestFileVersions[] = [];
  const unreadable: WeakeningFinding[] = [];
  for (const file of diff.files) {
    const basePath = file.status === "A" ? undefined : (file.oldPath ?? file.path);
    const headPath = file.status === "D" ? undefined : file.path;
    const baseTest = isJsTest(basePath);
    const headTest = isJsTest(headPath);
    const base = baseTest ? readTestSource(basePath, "base") : null;
    const head = headTest ? readTestSource(headPath, "head") : null;
    if ((baseTest && base === null) || (headTest && head === null)) {
      unreadable.push({
        rule: "weakening_unverified",
        severity: "warning",
        file: headPath ?? basePath ?? file.path,
        line: 1,
        test: null,
        detail: "could not safely read test file for static analysis",
      });
      continue;
    }
    const path = head !== null ? headPath : basePath;
    if (path !== undefined && (base !== null || head !== null)) {
      files.push({ path, base, head, basePath });
    }
  }
  const symlinkCache = new Map<"base" | "head", Set<string>>();
  const blobCache = new Map<"base" | "head", Set<string>>();
  const traversesSymlink = (candidate: string, side: "base" | "head"): boolean => {
    try {
      let links = symlinkCache.get(side);
      if (!links) {
        const entries =
          side === "head" && workingTree
            ? git(diff.root, ["ls-files", "--stage", "-z"], gitBudget)
            : git(
                diff.root,
                ["ls-tree", "-r", "-z", side === "base" ? diff.base : diff.head],
                gitBudget,
              );
        const records = entries.split("\0");
        links = new Set(
          records
            .filter((entry) => entry.startsWith("120000 "))
            .map((entry) => entry.slice(entry.indexOf("\t") + 1)),
        );
        if (side !== "head" || !workingTree)
          blobCache.set(
            side,
            new Set(
              records
                .filter(
                  (entry) => entry.startsWith("100644 blob ") || entry.startsWith("100755 blob "),
                )
                .map((entry) => entry.slice(entry.indexOf("\t") + 1)),
            ),
          );
        symlinkCache.set(side, links);
      }
      let path = "";
      for (const part of candidate.split("/")) {
        path = path ? `${path}/${part}` : part;
        if (links.has(path)) return true;
        const entry = lstatSync(join(physicalRoot, path), { throwIfNoEntry: false });
        if (entry?.isSymbolicLink()) return true;
      }
      return false;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return true;
    }
  };
  const moduleCache = new Map<string, string | null>();
  const readSource = (candidate: string, side: "base" | "head"): string | null => {
    const key = `${side}:${candidate}`;
    if (!moduleCache.has(key)) {
      let source: string | null = null;
      try {
        if (traversesSymlink(candidate, side)) {
          source = null;
        } else if (side === "head" && workingTree) {
          const actual = realpathSync(join(physicalRoot, candidate));
          const within = relative(physicalRoot, actual);
          if (within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within)) {
            source = readFileSync(actual, "utf8");
          }
        } else if (blobCache.get(side)?.has(candidate)) {
          source = git(
            diff.root,
            ["show", `${side === "base" ? diff.base : diff.head}:${candidate}`],
            gitBudget,
          );
        }
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        source = null;
      }
      moduleCache.set(key, source);
    }
    return moduleCache.get(key) ?? null;
  };
  const readTarget = (target: string, side: "base" | "head") => {
    if (target === ".." || target.startsWith("../") || posix.isAbsolute(target)) return null;
    const extension = posix.extname(target);
    const candidates = extension
      ? [
          target,
          ...(extension === ".js"
            ? [`${target.slice(0, -3)}.ts`, `${target.slice(0, -3)}.tsx`]
            : []),
        ]
      : [
          target,
          ...[".ts", ".tsx", ".js", ".mjs", ".cjs"].map((suffix) => `${target}${suffix}`),
          ...[".ts", ".tsx", ".js", ".mjs", ".cjs"].map((suffix) => `${target}/index${suffix}`),
        ];
    const found: { path: string; source: string }[] = [];
    for (const candidate of candidates) {
      if (traversesSymlink(candidate, side)) return null;
      const source = readSource(candidate, side);
      if (source !== null) found.push({ path: candidate, source });
      if (candidate === target && found.length) return found[0] ?? null;
    }
    return found.length === 1 ? (found[0] ?? null) : null;
  };
  const readModule: ModuleLookup = (from, specifier, side) => {
    if (!isLocalSpecifier(specifier) || specifier.includes("\0")) return null;
    let target: string;
    if (specifier.startsWith("#")) {
      if (specifier === "#" || specifier.endsWith("/") || specifier.includes("*")) return null;
      let directory = posix.dirname(from);
      let mapping: unknown;
      let matched: string | null = null;
      for (;;) {
        const packageSource = readSource(posix.join(directory, "package.json"), side);
        if (packageSource !== null) {
          try {
            const parsed: unknown = JSON.parse(packageSource);
            const imports =
              parsed && typeof parsed === "object" && "imports" in parsed ? parsed.imports : null;
            if (!imports || typeof imports !== "object" || Array.isArray(imports)) return null;
            const entries = imports as Record<string, unknown>;
            if (Object.hasOwn(entries, specifier)) {
              mapping = entries[specifier];
            } else {
              const patterns = Object.keys(entries)
                .filter((key) => {
                  const star = key.indexOf("*");
                  return (
                    star !== -1 &&
                    star === key.lastIndexOf("*") &&
                    specifier.startsWith(key.slice(0, star)) &&
                    specifier.endsWith(key.slice(star + 1)) &&
                    specifier.length >= key.length
                  );
                })
                .sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length);
              const pattern = patterns[0];
              if (pattern) {
                const star = pattern.indexOf("*");
                matched = specifier.slice(star, specifier.length - (pattern.length - star - 1));
                mapping = entries[pattern];
              }
            }
          } catch {
            return null;
          }
          break;
        }
        if (directory === ".") return null;
        directory = posix.dirname(directory);
      }
      if (typeof mapping !== "string" || !mapping.startsWith("./")) return null;
      if (matched === null && mapping.includes("*")) return null;
      const relativeTarget = (matched === null ? mapping : mapping.replaceAll("*", matched)).slice(
        2,
      );
      if (
        relativeTarget.includes("%") ||
        relativeTarget.includes("\\") ||
        relativeTarget.includes("?") ||
        relativeTarget.includes("#") ||
        relativeTarget
          .split("/")
          .some(
            (segment) =>
              !segment || segment === "." || segment === ".." || segment === "node_modules",
          )
      )
        return null;
      target = posix.join(directory, relativeTarget);
    } else {
      target = posix.normalize(posix.join(posix.dirname(from), specifier));
    }
    return readTarget(target, side);
  };
  type Manifest = { directory: string; data: Record<string, unknown> };
  type ImportMetadata = {
    manifests: Manifest[];
    aliases: string[];
    uncertain: boolean;
    customResolver: boolean;
    relativeUncertain: boolean;
    paths: Set<string>;
  };
  const snapshotCache = new Map<"base" | "head", Set<string>>();
  const snapshotPaths = (side: "base" | "head"): Set<string> => {
    const cached = snapshotCache.get(side);
    if (cached) return cached;
    const paths =
      side === "head" && workingTree
        ? git(
            diff.root,
            ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
            gitBudget,
          )
        : git(
            diff.root,
            ["ls-tree", "-r", "--name-only", "-z", side === "base" ? diff.base : diff.head],
            gitBudget,
          );
    const result = new Set(paths.split("\0").filter(Boolean));
    snapshotCache.set(side, result);
    return result;
  };
  const configPathsCache = new Map<"base" | "head", Set<string>>();
  const configPaths = (side: "base" | "head"): Set<string> => {
    const cached = configPathsCache.get(side);
    if (cached) return cached;
    const result = new Set(
      [...snapshotPaths(side)].filter((path) => isProofConfig(posix.basename(path))),
    );
    configPathsCache.set(side, result);
    return result;
  };
  const metadataCache = new Map<"base" | "head", ImportMetadata>();
  const metadata = (side: "base" | "head"): ImportMetadata => {
    const cached = metadataCache.get(side);
    if (cached) return cached;
    const result: ImportMetadata = {
      manifests: [],
      aliases: [],
      uncertain: false,
      customResolver: false,
      relativeUncertain: false,
      paths: new Set(),
    };
    for (const path of snapshotPaths(side)) {
      if (/(?:^|\/)node_modules(?:\/|$)/.test(path)) {
        result.uncertain = true;
        continue;
      }
      const name = posix.basename(path);
      if (LOADER_CONFIG.test(name) || name === ".babelrc") {
        result.paths.add(path);
        result.uncertain = true;
        result.customResolver = true;
        continue;
      }
      const isPackage = name === "package.json";
      const isTsconfig = TS_CONFIG.test(name);
      if (!isPackage && !isTsconfig) continue;
      result.paths.add(path);
      const source = readSource(path, side);
      if (source === null) {
        result.uncertain = true;
        if (isTsconfig) result.relativeUncertain = true;
        continue;
      }
      let data: unknown;
      try {
        data = JSON.parse(source);
      } catch {
        result.uncertain = true;
        if (isTsconfig) result.relativeUncertain = true;
        continue;
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        result.uncertain = true;
        if (isTsconfig) result.relativeUncertain = true;
        continue;
      }
      const object = data as Record<string, unknown>;
      if (isPackage) {
        result.manifests.push({ directory: posix.dirname(path), data: object });
        if (
          ["jest", "browser", "react-native", "alias", "_moduleAliases"].some(
            (key) => key in object,
          )
        )
          result.customResolver = true;
        if (result.customResolver || ("imports" in object && typeof object.imports !== "object"))
          result.uncertain = true;
      } else {
        if ("extends" in object) {
          result.uncertain = true;
          result.relativeUncertain = true;
        }
        const compiler = object.compilerOptions;
        if (compiler && typeof compiler === "object" && !Array.isArray(compiler)) {
          const options = compiler as Record<string, unknown>;
          if ("baseUrl" in options) result.uncertain = true;
          if ("rootDirs" in options) result.relativeUncertain = true;
          if ("paths" in options) {
            if (!options.paths || typeof options.paths !== "object" || Array.isArray(options.paths))
              result.uncertain = true;
            else result.aliases.push(...Object.keys(options.paths));
          }
        } else if (compiler !== undefined) {
          result.uncertain = true;
          result.relativeUncertain = true;
        }
      }
    }
    metadataCache.set(side, result);
    return result;
  };
  const inertChanges = diff.changedPaths.every(
    (path) => MODULE_FILE.test(path) && !path.split("/").includes("__mocks__"),
  );
  const configCache = new Map<string, string | null>();
  const readProofConfig: ProofConfigLookup = (path, side) => {
    if (!inertChanges) return null;
    const key = `${side}:${path}`;
    if (configCache.has(key)) return configCache.get(key) ?? null;
    const unverified = () => {
      configCache.set(key, null);
      return null;
    };
    try {
      const paths = configPaths(side);
      const otherPaths = configPaths(side === "base" ? "head" : "base");
      const records: [string, string][] = [];
      let directory = posix.dirname(path);
      if (traversesSymlink(path, side)) return unverified();
      for (;;) {
        for (const name of readdirSync(join(physicalRoot, directory))) {
          if (!isProofConfig(name)) continue;
          const candidate = posix.join(directory, name);
          if (
            !paths.has(candidate) &&
            ((side === "head" && workingTree) || !otherPaths.has(candidate))
          )
            return unverified();
        }
        for (const candidate of [...paths]
          .filter((item) => posix.dirname(item) === directory)
          .sort()) {
          const source = readSource(candidate, side);
          if (source === null) return unverified();
          const name = posix.basename(candidate);
          if (name === "package.json" || TS_CONFIG.test(name)) {
            const data: unknown = JSON.parse(source);
            if (!data || typeof data !== "object" || Array.isArray(data)) return unverified();
            const compiler = "compilerOptions" in data ? data.compilerOptions : undefined;
            if (
              (name === "package.json" && "jest" in data) ||
              (TS_CONFIG.test(name) &&
                ("extends" in data ||
                  "references" in data ||
                  (compiler !== undefined &&
                    (compiler === null ||
                      typeof compiler !== "object" ||
                      Array.isArray(compiler))) ||
                  (compiler !== null && typeof compiler === "object" && "plugins" in compiler)))
            )
              return unverified();
          } else {
            const parsed = parseProof(source, candidate);
            if ("error" in parsed || !staticLoaderConfig(parsed.program)) return unverified();
          }
          records.push([candidate, source]);
        }
        if (directory === ".") break;
        directory = posix.dirname(directory);
      }
      for (let directory = dirname(physicalRoot); ; directory = dirname(directory)) {
        if (readdirSync(directory).some(isProofConfig)) return unverified();
        if (directory === dirname(directory)) break;
      }
      const context = JSON.stringify(records);
      configCache.set(key, context);
      return context;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return unverified();
    }
  };
  const resolvedCache = new Map<string, string | null>();
  const readProofModule: ProofLookup = (from, specifier, side, mode, loss) => {
    if (loss && specifier === "vitest" && runnerIdentity?.[side][from] !== true) return null;
    if (specifier.includes("\0") || isAbsolute(specifier)) return null;
    const { manifests, aliases, uncertain, customResolver, relativeUncertain, paths } =
      metadata(side);
    if (side === "head" && workingTree) {
      let directory = posix.dirname(from);
      for (;;) {
        let names: string[];
        try {
          names = readdirSync(join(diff.root, directory));
        } catch {
          return null;
        }
        if (names.some((name) => isProofConfig(name) && !paths.has(posix.join(directory, name))))
          return null;
        if (directory === ".") break;
        directory = posix.dirname(directory);
      }
    }
    const matchesAlias = aliases.some((alias) => {
      const star = alias.indexOf("*");
      return star < 0
        ? alias === specifier
        : star !== alias.lastIndexOf("*") ||
            (specifier.startsWith(alias.slice(0, star)) &&
              specifier.endsWith(alias.slice(star + 1)));
    });
    if (isLocalSpecifier(specifier)) {
      if (
        customResolver ||
        (specifier.startsWith("#") ? uncertain || matchesAlias : relativeUncertain)
      )
        return null;
      return readModule(from, specifier, side);
    }
    if (uncertain || matchesAlias) return null;
    if (isBuiltin(specifier)) return "external";
    const pieces = specifier.split("/");
    const packageName = specifier.startsWith("@") ? pieces.slice(0, 2).join("/") : pieces[0];
    if (!packageName) return null;
    const resolved = () => {
      const key = JSON.stringify([from, specifier, mode]);
      try {
        if (!resolvedCache.has(key)) {
          const path = join(physicalRoot, from);
          const args = [
            "--preserve-symlinks",
            "--experimental-import-meta-resolve",
            "--input-type=module",
            "--eval",
            mode === "require"
              ? "import {createRequire} from 'node:module';process.stdout.write(createRequire(process.argv[2]).resolve(process.argv[1]))"
              : "process.stdout.write(import.meta.resolve(process.argv[1],process.argv[2]))",
            "--",
            specifier,
            mode === "require" ? path : pathToFileURL(path).href,
          ];
          let output: string;
          if (budget) {
            const resolverBudget = new RunBudget(5 / 60);
            const limit = resolverBudget.deadline < budget.deadline ? resolverBudget : budget;
            try {
              const run = spawnWithBudget(
                process.execPath,
                args,
                { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
                limit,
                supervisedGroup,
              );
              if (run.error || run.status !== 0) throw run.error ?? new Error("Resolver failed");
              output = run.stdout;
            } catch (error) {
              if (
                error instanceof BudgetExceeded &&
                limit !== budget &&
                error.message === new BudgetExceeded().message
              ) {
                budget.check();
                resolvedCache.set(key, null);
                return null;
              }
              throw error;
            }
          } else {
            output = execFileSync(process.execPath, args, {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "pipe"],
              timeout: 5000,
            });
          }
          resolvedCache.set(key, mode === "require" ? output : fileURLToPath(output));
        }
        const target = resolvedCache.get(key);
        if (!target || !isAbsolute(target)) return null;
        const within = relative(physicalRoot, target);
        if (within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within)) {
          if (traversesSymlink(within.split(sep).join("/"), side)) return null;
        } else {
          let current = parsePath(target).root;
          for (const part of target.slice(current.length).split(sep)) {
            current = join(current, part);
            const entry = lstatSync(current, { throwIfNoEntry: false });
            if (!entry || entry.isSymbolicLink()) return null;
          }
        }
        for (let directory = dirname(target); ; directory = dirname(directory)) {
          const manifest = join(directory, "package.json");
          const path = relative(physicalRoot, manifest);
          if (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)) {
            if (traversesSymlink(path.split(sep).join("/"), side)) return null;
          } else if (lstatSync(manifest, { throwIfNoEntry: false })?.isSymbolicLink()) {
            return null;
          }
          if (directory === dirname(directory)) break;
        }
        return realpathSync(target);
      } catch (error) {
        if (
          error instanceof BudgetExceeded ||
          (supervisedGroup &&
            error instanceof Error &&
            "code" in error &&
            error.code === "ESUPERVISOR")
        )
          throw error;
        resolvedCache.set(key, null);
        return null;
      }
    };
    const local = manifests.filter(({ data }) => data.name === packageName);
    if (local.length > 1) return null;
    if (local.length === 1) {
      const manifest = local[0];
      if (!manifest) return null;
      const subpath = specifier.slice(packageName.length);
      const exports = manifest.data.exports;
      const mapping =
        typeof exports === "string" && subpath === ""
          ? exports
          : exports && typeof exports === "object" && !Array.isArray(exports)
            ? (exports as Record<string, unknown>)[subpath ? `.${subpath}` : "."]
            : undefined;
      if (typeof mapping !== "string" || !mapping.startsWith("./")) return null;
      const target = mapping.slice(2);
      if (
        target.includes("%") ||
        target.includes("\\") ||
        target.includes("?") ||
        target.includes("#") ||
        target
          .split("/")
          .some(
            (segment) =>
              !segment || segment === "." || segment === ".." || segment === "node_modules",
          )
      )
        return null;
      const module = readTarget(posix.join(manifest.directory, target), side);
      if (!module) return null;
      const directory = posix.dirname(from);
      const scope = manifests
        .filter(
          (item) =>
            item.directory === "." ||
            directory === item.directory ||
            directory.startsWith(`${item.directory}/`),
        )
        .sort((a, b) => b.directory.length - a.directory.length)[0];
      if (scope === manifest) return module;
      const actual = resolved();
      if (!actual) return null;
      const within = relative(physicalRoot, actual);
      return within.split(sep).join("/") === module.path ? module : null;
    }
    const actual = resolved();
    if (actual) {
      const relativePath = relative(physicalRoot, actual);
      if (
        relativePath !== ".." &&
        !relativePath.startsWith(`..${sep}`) &&
        !isAbsolute(relativePath) &&
        !relativePath.split(sep).includes("node_modules")
      ) {
        const path = relativePath.split(sep).join("/");
        const source = readSource(path, side);
        return source === null ? null : { path, source };
      }
      return "external";
    }
    return null;
  };
  const provenLosses: AssertionLossProof[] | undefined = losses ? [] : undefined;
  const findings = [
    ...unreadable,
    ...analyzeJsTests(files, readModule, readProofModule, readProofConfig, provenLosses),
    ...configFindings(diff.files),
  ].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  );
  budget?.check();
  if (losses && provenLosses) losses.push(...provenLosses);
  return findings;
}

function isLocalSpecifier(specifier: string): boolean {
  return specifier.startsWith(".") || specifier.startsWith("#");
}

export function analyzeJsTests(
  files: readonly TestFileVersions[],
  readModule?: ModuleLookup,
  readProofModule?: ProofLookup,
  readProofConfig?: ProofConfigLookup,
  losses?: AssertionLossProof[],
): WeakeningFinding[] {
  const findings: WeakeningFinding[] = [];
  const report = (
    file: string,
    rule: WeakeningFinding["rule"],
    severity: WeakeningFinding["severity"],
    line: number,
    test: string | null,
    detail: string,
  ) =>
    findings.push({
      rule,
      severity,
      file,
      line,
      test: test === null ? null : `${file} › ${test}`,
      detail,
    });
  const unverified = new Map<
    string,
    { file: string; line: number; test: string | null; parts: Set<string> }
  >();
  const warn = (file: string, line: number, test: string | null, part: string) => {
    const key = JSON.stringify([file, test]);
    const entry = unverified.get(key) ?? { file, line, test, parts: new Set<string>() };
    entry.parts.add(part);
    unverified.set(key, entry);
  };

  const pairs: {
    path: string;
    basePath: string;
    base: Suite | null;
    head: Suite | null;
    blocks: Map<Block, Block>;
    changed: boolean;
  }[] = [];
  for (const file of files) {
    const basePath = file.basePath ?? file.path;
    const base =
      file.base === null
        ? null
        : scan(
            file.base,
            basePath,
            (specifier) => readModule?.(basePath, specifier, "base") ?? null,
            (specifier, mode, loss) =>
              readProofModule
                ? readProofModule(basePath, specifier, "base", mode, loss)
                : isLocalSpecifier(specifier)
                  ? (readModule?.(basePath, specifier, "base") ?? null)
                  : null,
            (path) => (readProofConfig ? readProofConfig(path, "base") : ""),
            Boolean(losses),
          );
    const head =
      file.head === null
        ? null
        : scan(
            file.head,
            file.path,
            (specifier) => readModule?.(file.path, specifier, "head") ?? null,
            (specifier, mode, loss) =>
              readProofModule
                ? readProofModule(file.path, specifier, "head", mode, loss)
                : isLocalSpecifier(specifier)
                  ? (readModule?.(file.path, specifier, "head") ?? null)
                  : null,
            (path) => (readProofConfig ? readProofConfig(path, "head") : ""),
            Boolean(losses),
          );
    if (
      head === null &&
      (base === null ||
        "error" in base ||
        (base.suite.tests.length === 0 &&
          !base.suite.unknownRegistrations &&
          base.suite.generatedLine === null))
    ) {
      const why =
        base !== null && "error" in base ? "could not be parsed" : "has no recognizable tests";
      report(
        file.path,
        "test_file_deleted",
        "error",
        1,
        null,
        `test file deleted; its base version ${why}`,
      );
      continue;
    }
    const failed = [
      base !== null && "error" in base ? `base: ${base.error}` : null,
      head !== null && "error" in head ? `head: ${head.error}` : null,
    ].filter((reason) => reason !== null);
    if (failed.length > 0) {
      const tests = base !== null && "suite" in base ? base.suite.tests.length : null;
      report(
        file.path,
        "test_parse_failed",
        "warning",
        1,
        null,
        `could not parse ${failed.join("; ")}; ${tests === null ? "its tests" : plural(tests, "base test")} could not be verified`,
      );
      continue;
    }
    const baseSuite = base === null ? null : (base as { suite: Suite }).suite;
    const headSuite = head === null ? null : (head as { suite: Suite }).suite;
    preserveParameterizedTemplates(baseSuite, headSuite);
    preserveParameterizedTemplates(headSuite, baseSuite);
    pairs.push({
      path: file.path,
      basePath,
      base: baseSuite,
      head: headSuite,
      blocks: pairBlocks(baseSuite, headSuite),
      changed: file.base !== file.head,
    });
  }

  const uncertainTest = (test: TestCase, suite: Suite | null, knownRowCount = false): boolean =>
    test.conditional === true ||
    test.counts?.indirect === true ||
    test.chain.some(
      (block) =>
        block.indirect ||
        block.callbackUnknown ||
        block.pairingUnknown ||
        block.rowIdentityUnknown ||
        block.skipMayRun ||
        (block.suite &&
          suite?.blocks.some((other) => other !== block && other.suite && other.id === block.id)) ||
        Boolean(
          block.unverified?.some(
            (part) =>
              part !== "parameterized table" ||
              !knownRowCount ||
              !test.parameterized ||
              !block.rowTitleUnknown,
          ),
        ),
    ) ||
    Boolean(
      suite?.tests.some(
        (other) =>
          other !== test &&
          (other.id === test.id ||
            (test.parameterized &&
              other.parameterized?.template === test.parameterized.template &&
              other.parameterized.group !== test.parameterized.group)),
      ),
    );

  const provenLosses = new Map<string, AssertionLossProof>();
  const identity = (test: TestCase): string | null => {
    const titles = test.chain.map((block) => block.proofTitle);
    return titles.some((title) => title === null) ? null : JSON.stringify(titles);
  };
  const uniqueRegistration = (suite: Suite, target: Block): boolean => {
    if (!target.registration || !target.registrationKey) return false;
    const registrations = new Map<string, NonNullable<Block["registration"]>>();
    for (const test of suite.tests) {
      const block = test.chain.at(-1);
      if (!block?.registration || !block.registrationKey) return false;
      registrations.set(block.registrationKey, block.registration);
    }
    return [...registrations].every(
      ([key, range]) =>
        key === target.registrationKey ||
        range.endLine < (target.registration?.startLine ?? 0) ||
        range.startLine > (target.registration?.endLine ?? 0),
    );
  };

  const before = new Map<TestCase, TestCase>();
  const uncertainBefore = new Set<TestCase>();
  const uncertainTables = new Set<TestCase>();
  const lost = new Map<string, TestCase[]>();
  const movedRows = new Set<string>();
  const pool = new Map<string, TestCase[]>();
  const addedTests: { path: string; test: TestCase }[] = [];
  const generatedCandidates: { path: string; title: string | null; uncertain: boolean }[] = [];
  for (const { path, base, head, blocks, changed } of pairs) {
    const wrapperLine = head?.wrapperLine ?? base?.wrapperLine;
    if (wrapperLine !== null && wrapperLine !== undefined) {
      warn(path, wrapperLine, null, "test registration wrapper");
    }
    const generatedLine = head?.generatedLine ?? base?.generatedLine;
    if (generatedLine !== null && generatedLine !== undefined) {
      warn(path, generatedLine, null, "generated test registrations");
    }
    const conditionalLine = head?.conditionalLine ?? base?.conditionalLine;
    if (conditionalLine !== null && conditionalLine !== undefined) {
      warn(path, conditionalLine, null, "conditional test registration");
    }
    const unresolvedRunnerLine = head?.unresolvedRunnerLine ?? base?.unresolvedRunnerLine;
    if (unresolvedRunnerLine !== null && unresolvedRunnerLine !== undefined) {
      warn(path, unresolvedRunnerLine, null, "local test runner binding");
    }
    if (changed) {
      for (const [suite, tests] of [
        [base, base?.tests ?? []],
        [head, head?.tests ?? []],
      ] as const) {
        for (const test of tests) {
          const identity = test.virtual ? (test.parameterized?.template ?? null) : test.id;
          if (uncertainTest(test, suite))
            warn(path, test.line, identity, "test identity or execution");
          if (test.counts?.indirect)
            warn(path, test.line, identity, "assertion helper or control flow");
        }
      }
    }
    const oldGenerated = [...(base?.generated ?? [])];
    const changedGenerated: GeneratedRegistration[] = [];
    for (const next of head?.generated ?? []) {
      const index = oldGenerated.findIndex(
        (old) =>
          old.signature === next.signature &&
          JSON.stringify(old.rows) === JSON.stringify(next.rows) &&
          old.scope === next.scope &&
          old.skip === next.skip &&
          old.skipMayRun === next.skipMayRun,
      );
      if (index < 0) changedGenerated.push(next);
      else oldGenerated.splice(index, 1);
    }
    const oldTitles = oldGenerated.flatMap((item) =>
      item.skip && !item.skipMayRun ? [] : (item.rows?.map((row) => row.title) ?? []),
    );
    for (const next of changedGenerated) {
      if (next.skip && !next.skipMayRun) continue;
      if (next.rows === null) {
        generatedCandidates.push({ path, title: next.title, uncertain: true });
        continue;
      }
      for (const { title } of next.rows) {
        const index = oldTitles.indexOf(title);
        if (index >= 0) oldTitles.splice(index, 1);
        else generatedCandidates.push({ path, title, uncertain: false });
      }
    }
    const baseTests = new Map(base?.tests.map((test) => [test.chain.at(-1), test]));
    const headByBase = new Map([...blocks].map(([next, old]) => [old, next]));
    for (const test of head?.tests ?? []) {
      const block = test.chain.at(-1);
      const match = block ? baseTests.get(blocks.get(block)) : undefined;
      if (match) {
        before.set(test, match);
        if (
          match.virtual !== test.virtual ||
          (match.virtual &&
            test.virtual &&
            match.chain.at(-1)?.rowKind !== test.chain.at(-1)?.rowKind)
        ) {
          movedRows.add(path);
          warn(path, test.line, null, "test replacement identity");
        }
      }
      const unknownSuite = test.chain.find((ancestor) => blocks.get(ancestor)?.callbackUnknown);
      if (unknownSuite) {
        uncertainBefore.add(test);
        warn(path, unknownSuite.line, unknownSuite.id, "suite callback");
      }
    }
    const removed = (base?.tests ?? []).filter((test) => {
      if ([...before.values()].includes(test)) return false;
      if (test.virtual && isDefinitelySkipped(test)) return false;
      if (test.conditional) return false;
      if (head?.unknownRegistrations) return false;
      const unknownSuite = test.chain
        .map((block) => headByBase.get(block))
        .find((block) => block?.callbackUnknown);
      if (unknownSuite) {
        warn(path, unknownSuite.line, unknownSuite.id, "suite callback");
        return false;
      }
      if (head !== null) {
        const unknownTable = test.chain.find((block) => block.each?.rows === null);
        if (unknownTable) warn(path, test.line, test.id, "parameterized table");
        if (test.counts === null) warn(path, test.line, test.id, "test callback");
        if (unknownTable || test.counts === null) return false;
      }
      return true;
    });
    const added = (head?.tests ?? []).filter((test) => !before.has(test));
    for (const [old, renamed] of matchRewrites(removed, added)) {
      before.set(renamed, old);
      if (
        old.virtual !== renamed.virtual ||
        (old.virtual &&
          renamed.virtual &&
          old.chain.at(-1)?.rowKind !== renamed.chain.at(-1)?.rowKind)
      ) {
        movedRows.add(path);
        warn(path, renamed.line, null, "test replacement identity");
      }
    }
    lost.set(
      path,
      removed.filter((test) => ![...before.values()].includes(test)),
    );
    for (const test of added) {
      if (!before.has(test) && !isDefinitelySkipped(test)) addedTests.push({ path, test });
      if (before.has(test) || test.body === null) continue;
      if (isDefinitelySkipped(test)) continue;
      pool.set(test.body, [...(pool.get(test.body) ?? []), test]);
    }
  }
  for (const { path, head } of pairs) {
    for (const test of head?.tests ?? []) {
      const previous = before.get(test);
      if (!previous || !isDefinitelySkipped(test) || isDefinitelySkipped(previous)) continue;
      const replacement = addedTests.find(
        (entry) =>
          entry.path !== path &&
          !before.has(entry.test) &&
          (previous.virtual || entry.test.virtual) &&
          ((!previous.chain.at(-1)?.rowTitleUnknown &&
            !entry.test.chain.at(-1)?.rowTitleUnknown &&
            entry.test.title === previous.title) ||
            sameRowCallback(previous, entry.test)),
      );
      if (!replacement) continue;
      before.delete(test);
      before.set(replacement.test, previous);
      movedRows.add(path);
      warn(path, 1, null, "test replacement identity");
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const candidates = test.body === null ? undefined : pool.get(test.body);
      let moved = candidates?.shift();
      while (moved && before.has(moved)) moved = candidates?.shift();
      if (!moved) continue;
      before.set(moved, test);
      tests.splice(tests.indexOf(test), 1);
      if (test.virtual || moved.virtual) {
        movedRows.add(path);
        warn(path, 1, null, "test replacement identity");
      }
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const match = addedTests.find(
        (entry) =>
          entry.path !== path && !before.has(entry.test) && sameRowCallback(test, entry.test),
      );
      if (!match) continue;
      before.set(match.test, test);
      tests.splice(tests.indexOf(test), 1);
      movedRows.add(path);
      warn(path, 1, null, "test replacement identity");
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const match = addedTests.find(
        (entry) =>
          entry.path !== path &&
          !before.has(entry.test) &&
          (test.virtual || entry.test.virtual) &&
          !test.chain.at(-1)?.rowTitleUnknown &&
          !entry.test.chain.at(-1)?.rowTitleUnknown &&
          entry.test.title === test.title,
      );
      if (!match) continue;
      before.set(match.test, test);
      tests.splice(tests.indexOf(test), 1);
      movedRows.add(path);
      warn(path, 1, null, "test replacement identity");
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const index = generatedCandidates.findIndex(
        (candidate) =>
          candidate.title === test.title || (candidate.title === null && candidate.path === path),
      );
      if (index < 0) continue;
      const candidate = generatedCandidates[index];
      if (!candidate?.uncertain) generatedCandidates.splice(index, 1);
      tests.splice(tests.indexOf(test), 1);
      warn(path, 1, null, "test replacement identity");
    }
  }

  for (const [test, previous] of before) {
    if (test.conditional || previous.conditional) uncertainBefore.add(test);
    if (
      [...test.chain, ...previous.chain].some(
        (block) => block.each?.rows === null || block.rowIdentityUnknown,
      )
    ) {
      uncertainBefore.add(test);
      uncertainTables.add(test);
    }
  }
  for (const { path, basePath, base, head, blocks } of pairs) {
    const gone = lost.get(path) ?? [];
    const matched = new Set(before.values());
    const guaranteed = head?.unknownRegistrations
      ? 0
      : (base?.conditionalGroups ?? []).reduce(
          (total, group) =>
            total +
            Math.min(
              ...group.branches.map((branch) => branch.filter((test) => !matched.has(test)).length),
            ),
          0,
        );
    const otherAdditions = addedTests.filter(
      (entry) => entry.path !== path && !before.has(entry.test),
    );
    const unknownReplacement =
      addedTests.some(
        (entry) =>
          !before.has(entry.test) && entry.test.chain.some((block) => block.each?.rows === null),
      ) || generatedCandidates.some((candidate) => candidate.uncertain);
    for (const test of gone) {
      if (test.counts === null) warn(path, test.line, test.id, "test callback");
      for (const part of test.counts?.unverified ?? []) {
        if (part !== "imported assertion helper" && part !== "imported value helper") {
          warn(path, test.line, test.id, part);
        }
      }
      if (
        test.chain.some(
          (block) => block.each && (block.each.rows === null || block.each.signature === null),
        )
      )
        warn(path, test.line, test.id, "parameterized table");
      if (test.chain.some((block) => block.skipMayRun))
        warn(path, test.line, test.id, "conditional skip");
    }
    if (head === null) {
      const conditionalLost = unknownReplacement
        ? 0
        : Math.max(0, guaranteed - otherAdditions.length);
      if (
        gone.length > 0 ||
        conditionalLost > 0 ||
        (base && base.tests.length === 0 && otherAdditions.length === 0 && !unknownReplacement)
      ) {
        report(
          path,
          "test_file_deleted",
          otherAdditions.length > 0 || unknownReplacement || movedRows.has(path)
            ? "warning"
            : "error",
          1,
          null,
          gone.length + conditionalLost > 0
            ? `test file deleted with ${plural(gone.length + conditionalLost, "test")} not found in another changed test file`
            : "test file deleted; its tests could not be identified statically",
        );
      }
      continue;
    }
    const unmatched = head.tests.filter(
      (test) =>
        !before.has(test) &&
        !test.chain.some((block) => (block.skip && !block.skipMayRun) || block.each?.rows === 0),
    ).length;
    const unknownTableAddition = head.tests.some(
      (test) =>
        !before.has(test) &&
        !isDefinitelySkipped(test) &&
        test.chain.some((block) => block.each?.rows === null),
    );
    const lostCount = unknownTableAddition ? 0 : gone.length - unmatched;
    const conditionalLost = unknownReplacement
      ? 0
      : Math.max(0, guaranteed - Math.max(0, unmatched + otherAdditions.length - gone.length));
    if ((unmatched > 0 || unknownTableAddition) && gone.length > 0) {
      warn(path, 1, null, "test replacement identity");
    }
    const reportedDeletedGroups = new Set<number>();
    gone.forEach((test, index) => {
      if (index >= lostCount) return;
      const group = test.parameterized?.group;
      if (group !== undefined && reportedDeletedGroups.has(group)) return;
      if (group !== undefined) reportedDeletedGroups.add(group);
      const certain =
        !uncertainTest(test, base, true) &&
        unmatched === 0 &&
        !movedRows.has(path) &&
        otherAdditions.length === 0 &&
        !unknownReplacement;
      report(
        path,
        "test_deleted",
        certain ? "error" : "warning",
        unmatched > 0 ? 1 : test.line,
        unmatched > 0 ? null : test.id,
        unmatched > 0
          ? `${gone.length} tests removed and only ${unmatched} added in this file, so at least ${lostCount} were lost`
          : "test removed and not found renamed or moved in a changed test file",
      );
    });
    if (conditionalLost > 0) {
      report(
        path,
        "test_deleted",
        "warning",
        base?.conditionalGroups[0]?.line ?? 1,
        null,
        `at least ${plural(conditionalLost, "test")} removed across conditional alternatives`,
      );
    }

    const reportedSkipGroups = new Set<number>();
    const reportedSkippedTests = new Set<TestCase>();
    const reportedFocusGroups = new Set<number>();
    for (const block of head.blocks) {
      const old = blocks.get(block);
      const uncertainPairing = hasUncertainPairing(block) || block.conditional || old?.conditional;
      if (block.callbackUnknown || old?.callbackUnknown)
        warn(path, block.line, block.id, "suite callback");
      if (block.rowIdentityUnknown) warn(path, block.line, block.id, "parameterized row identity");
      const unverifiedParts = [...(block.unverified ?? []), ...(old?.unverified ?? [])];
      const rowTest =
        block.rowTitleUnknown && unverifiedParts.length
          ? head.tests.find((test) => test.chain.at(-1) === block)
          : undefined;
      for (const part of unverifiedParts) {
        warn(
          path,
          block.line,
          block.rowTitleUnknown ? (rowTest?.parameterized?.template ?? block.id) : block.id,
          part,
        );
      }
      const oldRows = old?.each ? old.each.rows : old ? 1 : null;
      const newRows = block.each ? block.each.rows : 1;
      if (block.groupLoss) {
        report(
          path,
          "test_deleted",
          "warning",
          block.line,
          block.id,
          `parameterized rows fell from ${block.groupLoss.before} to ${block.groupLoss.after} across repeated registrations`,
        );
      }
      if (block.pairingUnknown) warn(path, block.line, block.id, "parameterized table pairing");
      if (!uncertainPairing && oldRows !== null && newRows !== null && newRows < oldRows) {
        const test = head.tests.find((item) => item.chain.at(-1) === block);
        const previous = test ? before.get(test) : undefined;
        const descendants = head.tests.filter((item) => item.chain.includes(block));
        const oldDescendants = old
          ? (base?.tests.filter((item) => item.chain.includes(old)) ?? [])
          : [];
        const certainSuite =
          block.suite &&
          old?.suite &&
          block.each &&
          old.each &&
          descendants.length > 0 &&
          oldDescendants.length > 0 &&
          descendants.every((item) => !uncertainTest(item, head)) &&
          oldDescendants.every((item) => !uncertainTest(item, base));
        report(
          path,
          "test_deleted",
          (certainSuite ||
            (test && previous && !uncertainTest(test, head) && !uncertainTest(previous, base))) &&
            unmatched === 0 &&
            !movedRows.has(path) &&
            otherAdditions.length === 0 &&
            !unknownReplacement
            ? "error"
            : "warning",
          block.line,
          block.id,
          `${old?.each?.label ?? block.each?.label ?? "test"} rows fell from ${oldRows} to ${newRows}`,
        );
      }
      if (
        (old?.each && (old.each.rows === null || old.each.signature === null)) ||
        (block.each && (block.each.rows === null || block.each.signature === null))
      ) {
        warn(path, block.line, block.id, "parameterized table");
      }
      if (old?.skipMayRun || block.skipMayRun) {
        const test = head.tests.find((item) => item.chain.at(-1) === block);
        warn(
          path,
          block.line,
          test?.virtual ? (test.parameterized?.template ?? null) : block.id,
          "conditional skip",
        );
      }
      if (block.skip && !block.skipMayRun && uncertainPairing && !old?.skip)
        warn(path, block.line, block.id, "test skip identity or execution");
      if (block.skip && !block.skipMayRun && !uncertainPairing) {
        const stopped = head.tests.filter((test) => {
          const previous = before.get(test);
          return (
            test.chain.includes(block) &&
            previous !== undefined &&
            !uncertainBefore.has(test) &&
            !previous.chain.some((old) => old.skip && (!old.skipMayRun || block.skipMayRun))
          );
        });
        const ordinary = stopped.filter((test) => !test.virtual).length;
        if (ordinary > 0) {
          const certain = stopped
            .filter((test) => !test.virtual)
            .every((test) => {
              const previous = before.get(test);
              return previous && !uncertainTest(test, head) && !uncertainTest(previous, base);
            });
          report(
            path,
            "test_skipped",
            certain ? "error" : "warning",
            block.line,
            block.id,
            `${block.skip} added; ${plural(ordinary, "existing test")} no longer run`,
          );
        }
        for (const test of stopped.filter((item) => item.virtual)) {
          if (reportedSkippedTests.has(test)) continue;
          reportedSkippedTests.add(test);
          const group = test.parameterized?.group;
          if (group !== undefined && reportedSkipGroups.has(group)) continue;
          if (group !== undefined) reportedSkipGroups.add(group);
          const previous = before.get(test);
          report(
            path,
            "test_skipped",
            test.parameterized &&
              previous?.parameterized &&
              !uncertainTest(test, head, true) &&
              !uncertainTest(previous, base, true) &&
              !movedRows.has(path)
              ? "error"
              : "warning",
            block.line,
            test.id,
            `${block.skip} added; existing generated test no longer runs`,
          );
        }
      }
      if (block.only && !old?.only) {
        const test = head.tests.find((item) => item.chain.at(-1) === block);
        const group = test?.parameterized?.group;
        if (group !== undefined && reportedFocusGroups.has(group)) continue;
        if (group !== undefined) reportedFocusGroups.add(group);
        report(
          path,
          "test_focused",
          !uncertainPairing &&
            !block.indirect &&
            !head.blocks.some(
              (other) => other !== block && other.suite && block.suite && other.id === block.id,
            ) &&
            (!test ||
              ((!test.virtual || test.parameterized) &&
                !uncertainTest(test, head, Boolean(test.parameterized))))
            ? "error"
            : "warning",
          block.line,
          block.id,
          `${block.only} added; the other tests in the file are silently skipped`,
        );
      }
    }

    const reportedTestGroups = new Set<string>();
    for (const test of head.tests) {
      const previous = before.get(test);
      if (isDefinitelySkipped(test)) continue;
      if (test.conditional) continue;
      if (uncertainBefore.has(test) && !uncertainTables.has(test)) continue;
      if (test.chain.some((block) => block.pairingUnknown)) continue;
      if (
        test.counts?.unverified.has("generated callback control flow") ||
        previous?.counts?.unverified.has("generated callback control flow")
      ) {
        warn(
          path,
          test.line,
          test.parameterized?.template ?? null,
          "generated callback control flow",
        );
        continue;
      }
      if (test.counts === null || previous?.counts === null) {
        warn(path, test.line, test.id, "test callback");
      }
      const sameBody = test.body !== null && test.body === previous?.body;
      const oldImports = previous?.counts?.imports;
      const newImports = test.counts?.imports;
      const changedImports =
        oldImports &&
        newImports &&
        [...new Set([...newImports.keys(), ...oldImports.keys()])].some(
          (name) =>
            (sameBody || (newImports.has(name) && oldImports.has(name))) &&
            newImports.get(name) !== oldImports.get(name),
        );
      if (changedImports) warn(path, test.line, test.id, "imported assertion helper binding");
      for (const part of [
        ...(test.counts?.unverified ?? []),
        ...(previous?.counts?.unverified ?? []),
      ]) {
        if (
          (part === "imported assertion helper" || part === "imported value helper") &&
          sameBody &&
          !changedImports
        )
          continue;
        if (part === "imported value helper" && !changedImports) {
          const now = test.counts;
          const before = previous?.counts;
          const removed = before?.unverified.has(part) && !now?.unverified.has(part);
          if (
            !removed &&
            now &&
            now.assertions > 0 &&
            (!before || now.assertions >= before.assertions)
          ) {
            continue;
          }
        }
        warn(path, test.line, test.id, part);
      }
      if (test.counts === null || previous?.counts === null) continue;
      if (uncertainTables.has(test)) continue;
      const now = test.counts;
      const then = previous?.counts;
      if (
        losses &&
        base &&
        previous &&
        then &&
        base.tests.includes(previous) &&
        !base.unknownRegistrations &&
        !head.unknownRegistrations &&
        !isDefinitelySkipped(previous) &&
        !uncertainTest(previous, base) &&
        !uncertainTest(test, head) &&
        !uncertainBefore.has(test) &&
        previous.chain.length === test.chain.length &&
        test.chain.every((block, index) => blocks.get(block) === previous.chain[index]) &&
        hasOwnMatcherLoss(then, now)
      ) {
        const oldBlock = previous.chain.at(-1);
        const newBlock = test.chain.at(-1);
        const parameterized =
          Boolean(previous.parameterized || test.parameterized) ||
          [...previous.chain, ...test.chain].some((block) => block.each !== null);
        const oldIdentity = identity(previous);
        const newIdentity = identity(test);
        if (
          oldBlock?.proofRegistration &&
          oldBlock.proofRegistration === newBlock?.proofRegistration &&
          (!previous.virtual || previous.parameterized) &&
          (!test.virtual || test.parameterized) &&
          (parameterized
            ? uniqueRegistration(base, oldBlock) && uniqueRegistration(head, newBlock)
            : oldIdentity !== null &&
              oldIdentity === newIdentity &&
              base.tests.filter((item) => identity(item) === oldIdentity).length === 1 &&
              head.tests.filter((item) => identity(item) === newIdentity).length === 1)
        ) {
          const proof: AssertionLossProof = parameterized
            ? {
                baseFile: basePath,
                file: path,
                language: "js",
                identity: "",
                parameterized: true,
                baseRegistration: oldBlock.registration,
                registration: newBlock.registration,
              }
            : { baseFile: basePath, file: path, language: "js", identity: oldIdentity as string };
          provenLosses.set(JSON.stringify(proof), proof);
        }
      }
      if (then && now.unverified.size === 0 && now.assertions < then.assertions) {
        const group = test.parameterized?.group;
        const key = `assertions_removed:${group}`;
        if (group === undefined || !reportedTestGroups.has(key)) {
          if (group !== undefined) reportedTestGroups.add(key);
          report(
            path,
            "assertions_removed",
            "warning",
            test.line,
            test.id,
            `assertions fell from ${then.assertions} to ${now.assertions}`,
          );
        }
      } else if (
        now.unverified.size === 0 &&
        now.assertions === 0 &&
        test.body !== null &&
        test.body !== previous?.body
      ) {
        const group = test.parameterized?.group;
        const key = `no_assertions:${group}`;
        if (group === undefined || !reportedTestGroups.has(key)) {
          if (group !== undefined) reportedTestGroups.add(key);
          report(
            path,
            "no_assertions",
            "warning",
            test.line,
            test.id,
            `${previous ? "changed" : "added"} test has no assertions`,
          );
        }
      }
      const verifiedMatchers = now.unverified.size === 0 && then?.unverified.size === 0;
      const loosening = then
        ? matcherLoosening(then, now, !test.virtual && !previous?.virtual)
        : null;
      const aggregateLoosening = then && now.strict < then.strict && now.loose > then.loose;
      if (
        loosening === "unverified" ||
        loosening === "retained_unverified" ||
        (!verifiedMatchers && (loosening === "proven" || loosening === "possible"))
      ) {
        const generated =
          test.virtual && !test.parameterized && unverified.has(JSON.stringify([path, null]));
        warn(path, test.line, generated ? null : test.id, "changed assertion strength");
      }
      if (loosening === "changed_setup") {
        report(
          path,
          "weakening_unverified",
          "warning",
          test.line,
          test.id,
          "a retained strict matcher has changed test setup; its inputs could not be verified statically",
        );
      }
      if (
        then &&
        verifiedMatchers &&
        (loosening === "proven" ||
          loosening === "possible" ||
          (aggregateLoosening && loosening !== "retained" && loosening !== "retained_unverified"))
      ) {
        const group = test.parameterized?.group;
        const key = `assertion_loosened:${group}`;
        if (group === undefined || !reportedTestGroups.has(key)) {
          if (group !== undefined) reportedTestGroups.add(key);
          report(
            path,
            "assertion_loosened",
            !test.virtual &&
              !previous?.virtual &&
              previous?.id === test.id &&
              !isDefinitelySkipped(previous) &&
              !uncertainTest(test, head) &&
              !uncertainTest(previous, base) &&
              !then.indirect &&
              !now.indirect &&
              loosening === "proven"
              ? "error"
              : "warning",
            test.line,
            test.id,
            aggregateLoosening
              ? `strict matchers fell from ${then.strict} to ${now.strict} while loose ones rose from ${then.loose} to ${now.loose}`
              : loosening === "proven"
                ? "a strict matcher changed to a looser matcher on the same subject"
                : "a strict matcher may have changed to a looser matcher on the same subject",
          );
        }
      }
    }
  }
  for (const entry of unverified.values()) {
    report(
      entry.file,
      "weakening_unverified",
      "warning",
      entry.line,
      entry.test,
      `could not verify ${[...entry.parts].join(", ")} statically`,
    );
  }
  if (losses) {
    const existing = new Set(losses.map((proof) => JSON.stringify(proof)));
    for (const [key, proof] of provenLosses) if (!existing.has(key)) losses.push(proof);
  }
  return findings;
}

function preserveParameterizedTemplates(suite: Suite | null, other: Suite | null) {
  if (!suite || !other) return;
  const groups = new Map<number, TestCase>();
  for (const test of suite.tests) {
    if (test.parameterized) groups.set(test.parameterized.group, test);
  }
  const peers = new Map<number, TestCase>();
  for (const test of other.tests) {
    if (test.parameterized) peers.set(test.parameterized.group, test);
  }
  const reserved = new Set<number>();
  const used = new Set<number>();
  const sameTemplate = (a: TestCase, b: TestCase) =>
    a.parameterized?.template === b.parameterized?.template &&
    a.parameterized?.block.each?.signature === b.parameterized?.block.each?.signature &&
    a.parameterized?.block.each?.label === b.parameterized?.block.each?.label &&
    isDefinitelySkipped(a) === isDefinitelySkipped(b);
  for (const [group, example] of groups) {
    const peer = [...peers].find(
      ([id, test]) =>
        !used.has(id) &&
        sameTemplate(example, test) &&
        example.parameterized?.body === test.parameterized?.body,
    );
    if (!peer) continue;
    reserved.add(group);
    used.add(peer[0]);
  }
  for (const [group, example] of groups) {
    if (reserved.has(group)) continue;
    const candidates = [...peers].filter(
      ([id, test]) => !used.has(id) && sameTemplate(example, test),
    );
    const similar = [...groups].filter(
      ([id, test]) => !reserved.has(id) && sameTemplate(example, test),
    );
    if (candidates.length !== 1 || similar.length !== 1) continue;
    reserved.add(group);
    used.add((candidates[0] as [number, TestCase])[0]);
  }
  for (const [group, example] of groups) {
    const template = example.parameterized;
    if (!template || reserved.has(group)) continue;
    const legacy = other.tests.filter((test) => {
      const block = test.chain.at(-1);
      return (
        block?.each &&
        block.parent?.id === template.block.parent?.id &&
        block.each.label === template.block.each?.label
      );
    });
    const exact = legacy.some((test) => test.id === template.template);
    const signature = template.block.each?.signature;
    const matchingRows = legacy.filter(
      (test) => signature && test.chain.at(-1)?.each?.signature === signature,
    );
    const similarGroups = [...groups.values()].filter(
      (test) =>
        !reserved.has(test.parameterized?.group ?? -1) &&
        test.parameterized?.block.parent?.id === template.block.parent?.id &&
        test.parameterized?.block.each?.label === template.block.each?.label,
    );
    const similarRows = similarGroups.filter(
      (test) => signature && test.parameterized?.block.each?.signature === signature,
    );
    if (
      !exact &&
      !(matchingRows.length === 1 && similarRows.length === 1) &&
      !(legacy.length === 1 && similarGroups.length === 1)
    )
      continue;
    const groupTests = suite.tests.filter((test) => test.parameterized?.group === group);
    const groupBlocks = new Set(groupTests.map((test) => test.chain.at(-1)));
    const testIndex = suite.tests.indexOf(groupTests[0] as TestCase);
    const blockIndex = suite.blocks.findIndex((block) => groupBlocks.has(block));
    suite.tests = suite.tests.filter((test) => test.parameterized?.group !== group);
    suite.blocks = suite.blocks.filter((block) => !groupBlocks.has(block));
    suite.blocks.splice(blockIndex, 0, template.block);
    suite.tests.splice(testIndex, 0, {
      id: template.template,
      title: template.title,
      line: example.line,
      callback: example.callback,
      body: template.body,
      counts: example.counts,
      chain: [...example.chain.slice(0, -1), template.block],
      conditional: example.conditional,
    });
  }
}

function sameRowCallback(old: TestCase, next: TestCase): boolean {
  return (
    Boolean(old.virtual) !== Boolean(next.virtual) &&
    ((old.virtual === true &&
      !next.chain.some((block) => block.each) &&
      old.parameterized?.body != null &&
      old.parameterized.body === next.body) ||
      (next.virtual === true &&
        !old.chain.some((block) => block.each) &&
        next.parameterized?.body != null &&
        next.parameterized.body === old.body))
  );
}

function matchRewrites(removed: TestCase[], added: TestCase[]): [TestCase, TestCase][] {
  const pairs: [TestCase, TestCase][] = [];
  const used = new Set<TestCase>();
  for (const same of [
    (old: TestCase, renamed: TestCase) => old.body !== null && old.body === renamed.body,
    sameRowCallback,
    (old: TestCase, renamed: TestCase) =>
      !old.chain.at(-1)?.rowTitleUnknown &&
      !renamed.chain.at(-1)?.rowTitleUnknown &&
      old.title === renamed.title,
  ]) {
    for (const old of removed) {
      const renamed = added.find(
        (test) =>
          !used.has(test) &&
          !used.has(old) &&
          (isDefinitelySkipped(old) || !isDefinitelySkipped(test)) &&
          same(old, test),
      );
      if (!renamed) continue;
      used.add(old).add(renamed);
      pairs.push([old, renamed]);
    }
  }
  return pairs;
}

function sharesKnownTableRow(a: Block["each"], b: Block["each"]): boolean {
  if (!a?.signature || !b?.signature || a.rows === 0 || b.rows === 0) return false;
  if (a.signature === b.signature) return true;
  const rows = (signature: string): string[] => {
    const value: unknown = JSON.parse(signature);
    return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : [];
  };
  const previous = rows(a.signature);
  return rows(b.signature).some((row) => previous.includes(row));
}

function pairBlocks(base: Suite | null, head: Suite | null): Map<Block, Block> {
  const matches = new Map<Block, Block>();
  const pairChildren = (oldParent: Block | null, newParent: Block | null) => {
    const skipped = (block: Block) => Number(Boolean(block.skip && !block.skipMayRun));
    const oldBlocks = (base?.blocks.filter((block) => block.parent === oldParent) ?? []).sort(
      (a, b) => skipped(a) - skipped(b),
    );
    const newBlocks = (head?.blocks.filter((block) => block.parent === newParent) ?? []).sort(
      (a, b) => skipped(a) - skipped(b),
    );
    const used = new Set<Block>();
    const sameId = (a: Block, b: Block) =>
      a.id === b.id &&
      a.suite === b.suite &&
      (!(a.rowTitleUnknown || b.rowTitleUnknown) ||
        (a.rowValue != null && a.rowValue === b.rowValue));
    for (const next of newBlocks) {
      if (!next.each?.signature) continue;
      const old = oldBlocks.find(
        (block) =>
          !used.has(block) && sameId(block, next) && block.each?.signature === next.each?.signature,
      );
      if (old) {
        matches.set(next, old);
        used.add(old);
      }
    }
    const oldTests = new Map(base?.tests.map((test) => [test.chain.at(-1), test]));
    const newTests = new Map(head?.tests.map((test) => [test.chain.at(-1), test]));
    for (const next of newBlocks) {
      const body = newTests.get(next)?.body;
      if (matches.has(next) || next.suite || next.each || next.rowGroup !== undefined || !body)
        continue;
      const candidates = oldBlocks.filter(
        (block) =>
          !used.has(block) &&
          !block.each &&
          block.rowGroup === undefined &&
          sameId(block, next) &&
          oldTests.get(block)?.body === body,
      );
      const old = candidates.find((block) => skipped(block) === skipped(next)) ?? candidates[0];
      if (!old) continue;
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      if (matches.has(next) || !next.each || next.suite) continue;
      const exact = oldBlocks.filter((block) => !used.has(block) && sameId(block, next));
      const similar = newBlocks.filter((block) => !matches.has(block) && sameId(block, next));
      if (exact.length !== 1 || similar.length !== 1) continue;
      const old = exact[0] as Block;
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      if (matches.has(next) || !next.each?.signature || next.suite) continue;
      const signature = next.each.signature;
      const compatible = oldBlocks.filter(
        (block) =>
          !used.has(block) &&
          !block.suite &&
          block.each?.label === next.each?.label &&
          block.each?.signature === signature,
      );
      const similar = newBlocks.filter(
        (block) =>
          !matches.has(block) &&
          !block.suite &&
          block.each?.label === next.each?.label &&
          block.each?.signature === signature,
      );
      if (compatible.length !== 1 || similar.length !== 1) continue;
      const old = compatible[0] as Block;
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      const body = newTests.get(next)?.body;
      if (matches.has(next) || !next.each || next.suite || !body) continue;
      const compatible = oldBlocks.filter(
        (block) =>
          !used.has(block) &&
          !block.suite &&
          block.each?.label === next.each?.label &&
          oldTests.get(block)?.body === body,
      );
      const similar = newBlocks.filter(
        (block) =>
          !matches.has(block) &&
          !block.suite &&
          block.each?.label === next.each?.label &&
          newTests.get(block)?.body === body,
      );
      if (compatible.length !== 1 || similar.length !== 1) continue;
      const old = compatible[0] as Block;
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      if (matches.has(next) || !next.each || next.suite) continue;
      const compatible = oldBlocks.filter(
        (block) => !used.has(block) && !block.suite && block.each?.label === next.each?.label,
      );
      const similar = newBlocks.filter(
        (block) => !matches.has(block) && !block.suite && block.each?.label === next.each?.label,
      );
      if (compatible.length !== 1 || similar.length !== 1) continue;
      const old = compatible[0] as Block;
      matches.set(next, old);
      used.add(old);
    }
    const groups = (blocks: Block[]) => {
      const result = new Map<number, Block[]>();
      for (const block of blocks) {
        if (block.rowGroup === undefined || !block.rowKind) continue;
        result.set(block.rowGroup, [...(result.get(block.rowGroup) ?? []), block]);
      }
      return [...result.values()];
    };
    const oldGroups = groups(oldBlocks);
    const newGroups = groups(newBlocks);
    for (const group of newGroups) {
      const kind = group[0]?.rowKind;
      const template = newTests.get(group[0])?.parameterized;
      const candidates = oldGroups.filter(
        (items) => items[0]?.rowKind === kind && items.some((block) => !used.has(block)),
      );
      const sameTemplate = candidates.filter((items) => {
        const old = oldTests.get(items[0])?.parameterized;
        return (
          template &&
          old?.template === template.template &&
          old.block.each?.signature === template.block.each?.signature
        );
      });
      const sameBody = sameTemplate.filter(
        (items) => oldTests.get(items[0])?.parameterized?.body === template?.body,
      );
      const generated = template
        ? []
        : candidates.filter(
            (items) =>
              items[0] &&
              group[0] &&
              sameId(items[0], group[0]) &&
              items[0].rowIndex === group[0].rowIndex &&
              items[0].rowValue === group[0].rowValue,
          );
      const sameGeneratedBody = generated.filter(
        (items) => oldTests.get(items[0])?.body === newTests.get(group[0])?.body,
      );
      const candidate =
        sameBody[0] ??
        sameGeneratedBody[0] ??
        (sameTemplate.length === 1 ? sameTemplate[0] : undefined) ??
        (generated.length === 1 ? generated[0] : undefined) ??
        (candidates.length === 1 &&
        newGroups.filter((items) => items[0]?.rowKind === kind).length === 1
          ? candidates[0]
          : undefined);
      if (!candidate) continue;
      for (const next of group) {
        if (skipped(next) || next.rowValue == null) continue;
        const old = candidate.find(
          (block) =>
            !used.has(block) &&
            !skipped(block) &&
            block.rowIndex === next.rowIndex &&
            block.rowValue === next.rowValue,
        );
        if (!old) continue;
        matches.set(next, old);
        used.add(old);
      }
    }
    for (const next of newBlocks) {
      if (matches.has(next) || skipped(next) || next.suite) continue;
      const old = oldBlocks.find(
        (block) =>
          !used.has(block) &&
          !skipped(block) &&
          sameId(block, next) &&
          (block.rowGroup === undefined || next.rowGroup === undefined),
      );
      if (old) {
        matches.set(next, old);
        used.add(old);
      }
    }
    for (const group of newGroups) {
      const kind = group[0]?.rowKind;
      const candidates = oldGroups.filter((items) => items[0]?.rowKind === kind);
      if (
        candidates.length !== 1 ||
        newGroups.filter((items) => items[0]?.rowKind === kind).length !== 1
      )
        continue;
      for (const next of group) {
        if (matches.has(next) || next.rowValue == null) continue;
        const possible = candidates[0]?.filter(
          (block) =>
            !used.has(block) &&
            block.rowIndex === next.rowIndex &&
            block.rowValue === next.rowValue,
        );
        const old = possible?.find((block) => skipped(block) === skipped(next)) ?? possible?.[0];
        if (!old) continue;
        matches.set(next, old);
        used.add(old);
      }
      for (const next of group) {
        if (matches.has(next) || next.rowValue == null) continue;
        const remaining = candidates[0]?.filter(
          (block) => !used.has(block) && block.rowValue === next.rowValue,
        );
        const similar = group.filter(
          (block) => !matches.has(block) && block.rowValue === next.rowValue,
        );
        if (remaining?.length !== 1 || similar.length !== 1) continue;
        const old = remaining[0] as Block;
        matches.set(next, old);
        used.add(old);
      }
    }
    const grouped = new Set<Block>();
    for (const next of newBlocks) {
      if (matches.has(next) || grouped.has(next)) continue;
      const remainingNew = newBlocks.filter((block) => !matches.has(block) && sameId(block, next));
      const remainingOld = oldBlocks.filter((block) => !used.has(block) && sameId(block, next));
      for (const block of remainingNew) grouped.add(block);
      if (
        remainingOld.length === 0 ||
        remainingNew.length === 0 ||
        (remainingOld.length === 1 && remainingNew.length === 1) ||
        ![...remainingOld, ...remainingNew].some((block) => block.each)
      )
        continue;
      for (const block of remainingNew) block.pairingUnknown = true;
      const oldCounts = remainingOld.map((block) => (block.each ? block.each.rows : 1));
      const newCounts = remainingNew.map((block) => (block.each ? block.each.rows : 1));
      if (
        remainingOld.length === remainingNew.length &&
        oldCounts.every((count) => count !== null) &&
        newCounts.every((count) => count !== null)
      ) {
        const before = oldCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
        const after = newCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
        if (before > after) next.groupLoss = { before, after };
      }
    }
    for (const next of newBlocks) {
      if (matches.has(next)) continue;
      const candidates = oldBlocks.filter((block) => !used.has(block) && sameId(block, next));
      const old =
        candidates.find(
          (block) =>
            next.rowValue != null &&
            block.rowValue === next.rowValue &&
            skipped(block) === skipped(next),
        ) ??
        candidates.find((block) => skipped(block) === skipped(next)) ??
        candidates[0];
      if (old) {
        matches.set(next, old);
        used.add(old);
      }
    }
    for (const next of newBlocks) {
      const old = matches.get(next);
      if (
        old?.each &&
        next.each &&
        !old.suite &&
        !next.suite &&
        old.each.rows !== 0 &&
        next.each.rows !== 0 &&
        !sharesKnownTableRow(old.each, next.each)
      ) {
        next.rowIdentityUnknown = true;
      }
      if (old) pairChildren(old, next);
    }
  };
  pairChildren(null, null);
  return matches;
}

function hasUncertainPairing(block: Block): boolean {
  let current: Block | null = block;
  while (current) {
    if (current.pairingUnknown) return true;
    current = current.parent;
  }
  return false;
}

function configFindings(files: readonly ChangedFile[]): WeakeningFinding[] {
  return files
    .filter((file) => CONFIG_FILE.test(basename(file.path)))
    .map((file) => ({
      rule: "test_config_changed" as const,
      severity: "info" as const,
      file: file.path,
      line: 1,
      test: null,
      detail: `test runner config ${CONFIG_VERBS[file.status]}`,
    }));
}

function isDefinitelySkipped(test: TestCase): boolean {
  return test.chain.some((block) => block.skip !== null && !block.skipMayRun);
}

function matcherLoosening(
  before: Counts,
  after: Counts,
  warnUnmatched: boolean,
):
  | "proven"
  | "possible"
  | "unverified"
  | "retained"
  | "retained_unverified"
  | "changed_setup"
  | null {
  const remaining = [...after.matchers];
  const opaque = [...after.opaqueMatchers];
  const sameOtherBody = (old: { node: Node }, next: { node: Node }) => {
    if (
      before.proofBody === null ||
      after.proofBody === null ||
      old.node.start == null ||
      old.node.end == null ||
      next.node.start == null ||
      next.node.end == null
    )
      return false;
    const outside = (tokens: ProofToken[], start: number, end: number) =>
      JSON.stringify(
        tokens
          .filter((token) => token.end <= start || token.start >= end)
          .map((token) => token.text),
      );
    return (
      outside(before.proofTokens, old.node.start, old.node.end) ===
        outside(after.proofTokens, next.node.start, next.node.end) &&
      proofShape(before.proofBody, new Set([old.node])) ===
        proofShape(after.proofBody, new Set([next.node]))
    );
  };
  const removed = before.matchers.flatMap((matcher, position) => {
    const index = remaining.findIndex((next) => next.signature === matcher.signature);
    if (index >= 0) {
      const equivalent = remaining[index];
      if (
        equivalent &&
        proofShape(matcher.node, new Set()) !== proofShape(equivalent.node, new Set()) &&
        !sameOtherBody(matcher, equivalent)
      )
        return [{ matcher, position }];
      remaining.splice(index, 1);
      return [];
    }
    const opaqueIndex = opaque.findIndex((next) => next.signature === matcher.signature);
    if (opaqueIndex < 0) return [{ matcher, position }];
    const equivalent = opaque[opaqueIndex];
    if (
      !equivalent ||
      !sameOtherBody(matcher, equivalent) ||
      (equivalent.chaiBoolean &&
        (before.proofContext === null || before.proofContext !== after.proofContext))
    )
      return [{ matcher, position }];
    opaque.splice(opaqueIndex, 1);
    return [];
  });
  const removedOpaque = before.opaqueMatchers.filter((previous) => {
    const index = opaque.findIndex((next) => next.signature === previous.signature);
    if (index >= 0) {
      const equivalent = opaque[index];
      if (
        equivalent &&
        proofShape(previous.node, new Set()) !== proofShape(equivalent.node, new Set()) &&
        !sameOtherBody(previous, equivalent)
      )
        return true;
      opaque.splice(index, 1);
      return false;
    }
    const directIndex = remaining.findIndex((next) => next.signature === previous.signature);
    if (directIndex < 0) return true;
    const equivalent = remaining[directIndex];
    if (
      !equivalent ||
      !sameOtherBody(previous, equivalent) ||
      (previous.chaiBoolean &&
        (before.proofContext === null || before.proofContext !== after.proofContext))
    )
      return true;
    remaining.splice(directIndex, 1);
    return false;
  });
  const weaker = (old: Counts["matchers"][number], next: Counts["matchers"][number]) => {
    const sameExpected =
      old.arguments === 1 &&
      next.arguments === 1 &&
      old.expected !== null &&
      old.expected === next.expected;
    const ladder =
      (old.name === "toStrictEqual" &&
        (next.name === "toEqual" || next.name === "toMatchObject")) ||
      (old.name === "toEqual" && next.name === "toMatchObject") ||
      (old.name === "toBe" && (next.name === "toEqual" || next.name === "toStrictEqual"));
    const countToPresence =
      (old.name === "toHaveBeenCalledTimes" && next.name === "toHaveBeenCalled") ||
      (old.name === "toHaveReturnedTimes" && next.name === "toHaveReturned");
    return (
      (ladder &&
        sameExpected &&
        !old.primitive &&
        !next.primitive &&
        (next.name !== "toMatchObject" || old.objectExpected)) ||
      (old.name === "toHaveBeenCalledWith" &&
        next.name === "toHaveBeenCalled" &&
        next.arguments === 0) ||
      (old.name === "toHaveReturnedWith" &&
        old.arguments === 1 &&
        next.name === "toHaveReturned" &&
        next.arguments === 0) ||
      (countToPresence && old.positiveInteger && old.arguments === 1 && next.arguments === 0) ||
      (old.name === "toBeNull" &&
        old.arguments === 0 &&
        next.arguments === 0 &&
        (next.name === "toBeDefined" || next.name === "toBeFalsy")) ||
      ((old.name === "toBeUndefined" || old.name === "toBeNaN") &&
        old.arguments === 0 &&
        next.name === "toBeFalsy" &&
        next.arguments === 0) ||
      (old.name === "toBeTruthy" &&
        old.arguments === 0 &&
        next.name === "toBeDefined" &&
        next.arguments === 0) ||
      (THROW_MATCHERS.has(old.name) &&
        old.throwExpectation === "specific" &&
        THROW_MATCHERS.has(next.name) &&
        next.throwExpectation === "any") ||
      (["toBe", "toEqual", "toStrictEqual"].includes(old.name) &&
        old.arguments === 1 &&
        next.arguments === 0 &&
        ((next.name === "toBeDefined" && old.defined) ||
          (next.name === "toBeTruthy" && old.truthy === true) ||
          (next.name === "toBeFalsy" && old.truthy === false)))
    );
  };
  const retained = (old: Counts["matchers"][number]) =>
    after.matchers.find(
      (next) =>
        old.target === next.target &&
        (old.signature === next.signature ||
          (before.proofContext !== null &&
            before.proofContext === after.proofContext &&
            old.context === next.context &&
            ((old.throwExpectation === "any" && next.throwExpectation === "any") ||
              weaker(next, old) ||
              (old.arguments === 1 &&
                next.arguments === 1 &&
                old.expected !== null &&
                old.expected === next.expected &&
                ["toBe", "toEqual", "toStrictEqual"].includes(old.name) &&
                ["toBe", "toEqual", "toStrictEqual"].includes(next.name) &&
                old.primitive &&
                next.primitive)))),
    );
  const sameContext = (old: Counts["matchers"][number], next: Counts["matchers"][number]) => {
    if (
      before.assertions !== 1 ||
      after.assertions !== 1 ||
      before.proofContext === null ||
      before.proofContext !== after.proofContext ||
      old.subjectText === null ||
      old.subjectText !== next.subjectText
    )
      return false;
    return sameOtherBody(old, next);
  };
  let possible = false;
  let retainedUnverified = false;
  for (const { matcher: old, position } of removed) {
    const sameConstraint = retained(old);
    if (sameConstraint) {
      if (!sameOtherBody(old, sameConstraint)) retainedUnverified = true;
      if (
        (before.proofWrites || after.proofWrites) &&
        remaining.some(
          (next) =>
            next.target === old.target &&
            (LOOSE_MATCHERS.has(next.name) ||
              (THROW_MATCHERS.has(next.name) && next.arguments === 0)),
        )
      )
        possible = true;
      continue;
    }
    for (const next of remaining) {
      if (old.target !== next.target) continue;
      const ladder =
        (old.name === "toStrictEqual" &&
          (next.name === "toEqual" || next.name === "toMatchObject")) ||
        (old.name === "toEqual" && next.name === "toMatchObject") ||
        (old.name === "toBe" && (next.name === "toEqual" || next.name === "toStrictEqual"));
      const sameExpected =
        old.arguments === 1 &&
        next.arguments === 1 &&
        old.expected !== null &&
        old.expected === next.expected;
      const reverse =
        (old.name === "toEqual" && next.name === "toStrictEqual") ||
        (old.name === "toMatchObject" &&
          (next.name === "toEqual" || next.name === "toStrictEqual"));
      if ((ladder || reverse) && !sameExpected) possible = true;
      if (
        ladder &&
        sameExpected &&
        !old.primitive &&
        next.name === "toMatchObject" &&
        !old.objectExpected
      )
        possible = true;
      const countToPresence =
        (old.name === "toHaveBeenCalledTimes" && next.name === "toHaveBeenCalled") ||
        (old.name === "toHaveReturnedTimes" && next.name === "toHaveReturned");
      if (countToPresence && (!old.positiveInteger || old.arguments !== 1 || next.arguments !== 0))
        possible = true;
      if (!weaker(old, next)) continue;
      const ambiguous =
        removed.some(
          (other) =>
            other.matcher !== old &&
            other.matcher.target === old.target &&
            (STRICT_MATCHERS.has(other.matcher.name) ||
              (THROW_MATCHERS.has(other.matcher.name) && other.matcher.arguments > 0)),
        ) ||
        opaque.some((other) => other.target === old.target) ||
        remaining.some((other) => other !== next && other.target === old.target);
      if (!ambiguous && after.matchers[position] === next && sameContext(old, next))
        return "proven";
      possible = true;
    }
  }
  if (
    warnUnmatched &&
    removed.some(
      ({ matcher }) =>
        !retained(matcher) &&
        (STRICT_MATCHERS.has(matcher.name) ||
          (THROW_MATCHERS.has(matcher.name) && matcher.arguments > 0)) &&
        (remaining.some(
          (next) =>
            next.target !== matcher.target ||
            LOOSE_MATCHERS.has(next.name) ||
            (THROW_MATCHERS.has(next.name) && next.arguments === 0),
        ) ||
          opaque.some((next) => next.target !== matcher.target)),
    )
  )
    possible = true;
  if (possible) return "possible";
  if (retainedUnverified) return "retained_unverified";
  if (
    (remaining.length > 0 || opaque.length > 0) &&
    (removed.some(({ matcher }) => !retained(matcher)) || removedOpaque.length > 0)
  )
    return "unverified";
  const strict = before.matchers.filter(
    (matcher) =>
      STRICT_MATCHERS.has(matcher.name) ||
      (THROW_MATCHERS.has(matcher.name) && matcher.arguments > 0),
  );
  const setup = (counts: Counts): string | null => {
    if (!counts.proofBody) return null;
    const statements: unknown[] = [];
    const visit = (node: Node) => {
      if (counts.matchers.some((matcher) => matcher.node === node)) return;
      if (
        node.type === "VariableDeclaration" ||
        node.type === "AssignmentExpression" ||
        node.type === "UpdateExpression"
      ) {
        if (node.start == null || node.end == null) return;
        const start = node.start;
        const end = node.end;
        statements.push([
          proofShape(node, new Set()),
          counts.proofTokens
            .filter((token) => token.start >= start && token.end <= end)
            .map((token) => token.text),
        ]);
        return;
      }
      for (const child of children(node)) visit(child);
    };
    visit(counts.proofBody);
    return JSON.stringify(statements);
  };
  if (
    warnUnmatched &&
    strict.some((old) => after.matchers.some((next) => next.signature === old.signature)) &&
    setup(before) !== setup(after)
  )
    return "changed_setup";
  return before.strict > 0 &&
    strict.length === before.strict &&
    strict.every((matcher) => {
      const next = retained(matcher);
      return Boolean(next);
    })
    ? "retained"
    : null;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function localModuleInfo(module: { path: string; source: string }): {
  runners: Map<string, string>;
  nonAsserting: Set<string>;
} {
  const runners = new Map<string, string>();
  const nonAsserting = new Set<string>();
  const aliases = new Map<string, string>();
  const mutable = new Set<string>();
  let program: ReturnType<typeof parse>["program"];
  try {
    const plugins: ParserPlugin[] = /\.[cm]?tsx?$/.test(module.path) ? ["typescript"] : [];
    if (/\.(?:[cm]?jsx?|tsx)$/.test(module.path)) plugins.push("jsx");
    plugins.push("decorators");
    const parsed = parse(module.source, {
      sourceType: "unambiguous",
      errorRecovery: true,
      plugins,
    });
    if (parsed.errors?.length) return { runners, nonAsserting };
    program = parsed.program;
  } catch {
    return { runners, nonAsserting };
  }
  const collectWrites = (node: Node) => {
    if (node.type === "AssignmentExpression") {
      for (const name of parameterNames(node.left)) mutable.add(name);
    } else if (node.type === "UpdateExpression") {
      for (const name of parameterNames(node.argument)) mutable.add(name);
    } else if (node.type === "ForInStatement" || node.type === "ForOfStatement") {
      for (const name of parameterNames(node.left)) mutable.add(name);
    }
    for (const child of children(node)) collectWrites(child);
  };
  collectWrites(program);
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration" || !RUNNERS.has(statement.source.value)) continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === "ImportSpecifier") {
        const name =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : specifier.imported.value;
        if (isApiName(name)) aliases.set(specifier.local.name, name);
      } else if (
        specifier.type === "ImportDefaultSpecifier" &&
        statement.source.value === "node:test"
      ) {
        aliases.set(specifier.local.name, "test");
      }
    }
  }
  const runnerValue = (node: Node): string | undefined => {
    if (node.type === "Identifier") return aliases.get(node.name);
    if (
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "ParenthesizedExpression"
    ) {
      return runnerValue(node.expression);
    }
    if (
      node.type === "CallExpression" &&
      node.callee.type === "MemberExpression" &&
      !node.callee.computed &&
      node.callee.property.type === "Identifier" &&
      node.callee.property.name === "extend"
    ) {
      return runnerValue(node.callee.object);
    }
    return undefined;
  };
  const pureFunctions = new Set<string>();
  const noAssertions = (node: Node, parameters: ReadonlySet<string>): boolean => {
    if (node.type === "Identifier") return parameters.has(node.name);
    if (
      node.type !== "BlockStatement" &&
      node.type !== "ReturnStatement" &&
      node.type !== "IfStatement" &&
      node.type !== "ExpressionStatement" &&
      node.type !== "EmptyStatement" &&
      node.type !== "BinaryExpression" &&
      node.type !== "LogicalExpression" &&
      node.type !== "ConditionalExpression" &&
      node.type !== "UnaryExpression" &&
      node.type !== "ParenthesizedExpression" &&
      node.type !== "NumericLiteral" &&
      node.type !== "StringLiteral" &&
      node.type !== "BooleanLiteral" &&
      node.type !== "BigIntLiteral" &&
      node.type !== "NullLiteral"
    )
      return false;
    if (node.type === "UnaryExpression" && node.operator === "delete") return false;
    return [...children(node)].every((child) => noAssertions(child, parameters));
  };
  const pureFunction = (fn: Fn) =>
    fn.params.every((param) => param.type === "Identifier") &&
    noAssertions(fn.body, new Set(fn.params.flatMap(parameterNames)));
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (
      declaration?.type === "FunctionDeclaration" &&
      declaration.id &&
      !mutable.has(declaration.id.name) &&
      pureFunction(declaration)
    ) {
      pureFunctions.add(declaration.id.name);
    }
    if (declaration?.type !== "VariableDeclaration" || declaration.kind === "var") continue;
    for (const binding of declaration.declarations) {
      if (binding.id.type !== "Identifier" || !binding.init || mutable.has(binding.id.name))
        continue;
      if (
        (binding.init.type === "ArrowFunctionExpression" ||
          binding.init.type === "FunctionExpression") &&
        pureFunction(binding.init)
      ) {
        pureFunctions.add(binding.id.name);
      }
      const name = runnerValue(binding.init);
      if (name) aliases.set(binding.id.name, name);
    }
  }
  for (const statement of program.body) {
    if (statement.type === "ExportAllDeclaration" && RUNNERS.has(statement.source.value)) {
      for (const name of [...TEST_FUNCTIONS, ...SUITE_FUNCTIONS]) runners.set(name, name);
    } else if (statement.type === "ExportDefaultDeclaration") {
      const name = runnerValue(statement.declaration);
      if (name) runners.set("default", name);
    } else if (statement.type === "ExportNamedDeclaration") {
      if (
        statement.declaration?.type === "FunctionDeclaration" &&
        statement.declaration.id &&
        pureFunctions.has(statement.declaration.id.name)
      ) {
        nonAsserting.add(statement.declaration.id.name);
      }
      if (statement.declaration?.type === "VariableDeclaration") {
        for (const binding of statement.declaration.declarations) {
          if (binding.id.type !== "Identifier") continue;
          const name = aliases.get(binding.id.name);
          if (name) runners.set(binding.id.name, name);
          if (pureFunctions.has(binding.id.name)) nonAsserting.add(binding.id.name);
        }
      }
      for (const specifier of statement.specifiers) {
        if (specifier.type !== "ExportSpecifier") continue;
        const local =
          specifier.local.type === "Identifier" ? specifier.local.name : specifier.local.value;
        const exported =
          specifier.exported.type === "Identifier"
            ? specifier.exported.name
            : specifier.exported.value;
        const name = statement.source
          ? RUNNERS.has(statement.source.value) && isApiName(local)
            ? local
            : undefined
          : aliases.get(local);
        if (name) runners.set(exported, name);
        if (!statement.source && pureFunctions.has(local)) nonAsserting.add(exported);
      }
    }
  }
  return { runners, nonAsserting };
}

function proofShape(node: Node, excluded: ReadonlySet<Node>): string {
  return JSON.stringify(node, (key, value) => {
    if (value && typeof value === "object" && excluded.has(value)) return "<test-body>";
    if (typeof value === "bigint") return ["<bigint>", value.toString()];
    return key === "start" || key === "end" || SKIPPED_KEYS.has(key) ? undefined : value;
  });
}

function hasOwnMatcherLoss(before: Counts, after: Counts): boolean {
  if (
    before.proofBody === null ||
    after.proofBody === null ||
    before.lossContext === null ||
    before.lossContext !== after.lossContext ||
    !before.lossSafe ||
    !after.lossSafe ||
    before.indirect ||
    after.indirect ||
    before.proofWrites ||
    after.proofWrites ||
    before.unverified.size > 0 ||
    after.unverified.size > 0 ||
    before.lossMatchers.length <= after.lossMatchers.length
  )
    return false;

  const remaining = [...before.lossMatchers];
  for (const matcher of after.lossMatchers) {
    const shape = proofShape(matcher, new Set());
    const index = remaining.findIndex((previous) => proofShape(previous, new Set()) === shape);
    if (index < 0) return false;
    remaining.splice(index, 1);
  }

  const concise = Symbol();
  const normalize = (value: unknown, excluded: ReadonlySet<Node>): unknown => {
    if (typeof value === "bigint") return ["<bigint>", value.toString()];
    if (Array.isArray(value))
      return value.filter((item) => !excluded.has(item)).map((item) => normalize(item, excluded));
    if (!value || typeof value !== "object") return value;
    if (excluded.has(value as Node)) return concise;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "start" && key !== "end" && !SKIPPED_KEYS.has(key))
        .map(([key, item]) => [key, normalize(item, excluded)]),
    );
  };
  const isNoop = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    const node = value as Record<string, unknown>;
    if (node.type === "BlockStatement") {
      return (
        Array.isArray(node.directives) &&
        node.directives.length === 0 &&
        Array.isArray(node.body) &&
        (node.body.length === 0 || (node.body.length === 1 && isNoop(node.body[0])))
      );
    }
    if (node.type === "ExpressionStatement") return isNoop(node.expression);
    const argument = node.argument as Record<string, unknown> | undefined;
    return (
      node.type === "UnaryExpression" &&
      node.operator === "void" &&
      argument?.type === "NumericLiteral" &&
      argument.value === 0
    );
  };
  const equal = (old: unknown, next: unknown): boolean => {
    if (old === concise) return next === concise || isNoop(next);
    if (Array.isArray(old) || Array.isArray(next))
      return (
        Array.isArray(old) &&
        Array.isArray(next) &&
        old.length === next.length &&
        old.every((value, index) => equal(value, next[index]))
      );
    if (old && next && typeof old === "object" && typeof next === "object") {
      const previous = old as Record<string, unknown>;
      const current = next as Record<string, unknown>;
      const keys = Object.keys(previous);
      return (
        keys.length === Object.keys(current).length &&
        keys.every((key) => Object.hasOwn(current, key) && equal(previous[key], current[key]))
      );
    }
    return old === next;
  };
  const oldMatchers = new Set(before.lossMatchers);
  const newMatchers = new Set(after.lossMatchers);
  if (!equal(normalize(before.proofBody, oldMatchers), normalize(after.proofBody, newMatchers)))
    return false;

  if (remaining.some((matcher) => matcher.type === "CallExpression")) return true;
  const outside = (tokens: ProofToken[], excluded: ReadonlySet<Node>) => {
    const ranges = [...excluded].map((node) => [node.start, node.end] as const);
    if (ranges.some(([start, end]) => start == null || end == null)) return null;
    return JSON.stringify(
      tokens
        .filter((token) =>
          ranges.every(
            ([start, end]) => token.end <= (start as number) || token.start >= (end as number),
          ),
        )
        .map((token) => token.text),
    );
  };
  const oldTokens = outside(before.proofTokens, oldMatchers);
  return oldTokens !== null && oldTokens === outside(after.proofTokens, newMatchers);
}

function parseProof(
  source: string,
  path: string,
): { program: Node; tokens: ProofToken[] } | { error: string } {
  const plugins: ParserPlugin[] = /\.[cm]?tsx?$/.test(path) ? ["typescript"] : [];
  if (/\.(?:[cm]?jsx?|tsx)$/.test(path)) plugins.push("jsx");
  plugins.push("decorators");
  try {
    const file = parse(source, {
      sourceType: "unambiguous",
      errorRecovery: true,
      plugins,
      tokens: true,
    });
    const [first] = file.errors ?? [];
    if (first) return { error: first.message };
    const tokens = (file.tokens ?? [])
      .filter((token) => typeof token.type !== "string" && token.start < token.end)
      .map((token) => ({
        start: token.start,
        end: token.end,
        text: source.slice(token.start, token.end),
      }));
    return { program: file.program, tokens };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

function hasModuleDependency(
  node: Node,
  staticImports = true,
  external?: (specifier: string, mode: "import" | "require") => boolean,
  excluded?: ReadonlySet<Node>,
): boolean {
  if (excluded?.has(node)) return false;
  if (
    staticImports &&
    (node.type === "ImportDeclaration" ||
      node.type === "ExportAllDeclaration" ||
      (node.type === "ExportNamedDeclaration" && node.source !== null))
  )
    return true;
  let source: Node | undefined;
  let mode: "import" | "require" = "require";
  if (node.type === "ImportExpression") {
    source = node.source;
    mode = "import";
  } else if (node.type === "TSExternalModuleReference") source = node.expression;
  else if (
    node.type === "CallExpression" &&
    ((node.callee.type === "Identifier" && node.callee.name === "require") ||
      node.callee.type === "Import" ||
      (node.callee.type === "MemberExpression" &&
        node.callee.object.type === "Identifier" &&
        node.callee.object.name === "module" &&
        ((node.callee.property.type === "Identifier" && node.callee.property.name === "require") ||
          (node.callee.property.type === "StringLiteral" &&
            node.callee.property.value === "require"))))
  ) {
    source = node.arguments[0];
    if (node.callee.type === "Import") mode = "import";
  }
  if (
    source &&
    (staticImports || source.type !== "StringLiteral" || !external?.(source.value, mode))
  )
    return true;
  return [...children(node)].some((child) =>
    hasModuleDependency(child, staticImports, external, excluded),
  );
}

function inertAssertionModule(program: Node): boolean {
  if (program.type !== "Program") return false;
  const value = (node: Node | null | undefined): boolean =>
    Boolean(
      node &&
        (node.type === "ArrowFunctionExpression" ||
          node.type === "FunctionExpression" ||
          staticValue(node) !== null ||
          (node.type === "CallExpression" &&
            node.callee.type === "Identifier" &&
            node.callee.name === "require" &&
            node.arguments.length === 1 &&
            node.arguments[0]?.type === "StringLiteral" &&
            NODE_ASSERT.has(node.arguments[0].value))),
    );
  const declaration = (node: Node): boolean => {
    if (node.type === "FunctionDeclaration")
      return Boolean(node.id && !["require", "exports", "module"].includes(node.id.name));
    return (
      node.type === "VariableDeclaration" &&
      node.kind === "const" &&
      node.declarations.every(
        (item) =>
          !parameterNames(item.id).some((name) =>
            ["require", "exports", "module"].includes(name),
          ) && value(item.init),
      )
    );
  };
  return program.body.every((statement) => {
    if (statement.type === "ImportDeclaration") return NODE_ASSERT.has(statement.source.value);
    if (statement.type === "ExportAllDeclaration") return NODE_ASSERT.has(statement.source.value);
    if (statement.type === "ExportNamedDeclaration") {
      if (statement.source) return NODE_ASSERT.has(statement.source.value);
      return statement.declaration ? declaration(statement.declaration) : true;
    }
    if (statement.type === "ExportDefaultDeclaration") {
      return statement.declaration.type === "FunctionDeclaration"
        ? declaration(statement.declaration)
        : value(statement.declaration);
    }
    if (
      statement.type === "ExpressionStatement" &&
      statement.expression.type === "AssignmentExpression" &&
      statement.expression.operator === "="
    ) {
      const path = memberPath(statement.expression.left);
      return Boolean(
        path &&
          ((path.length === 2 && path[0] === "exports") ||
            (path.length === 3 && path[0] === "module" && path[1] === "exports")) &&
          value(statement.expression.right),
      );
    }
    return declaration(statement);
  });
}

function hasCustomAssertions(node: Node): boolean {
  if (node.type === "CallExpression") {
    const path = memberPath(node.callee);
    if (
      path?.[0] === "expect" &&
      path.length === 2 &&
      (path[1] === "extend" || path[1] === "addEqualityTesters")
    )
      return true;
  }
  return [...children(node)].some(hasCustomAssertions);
}

function hasUnsafeRunnerMutation(node: Node): boolean {
  const namespaces = new Set<string>();
  if (node.type === "Program") {
    for (const statement of node.body) {
      if (statement.type !== "ImportDeclaration" || statement.source.value !== "vitest") continue;
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportNamespaceSpecifier") namespaces.add(specifier.local.name);
        if (
          specifier.type === "ImportSpecifier" &&
          ((specifier.imported.type === "Identifier" && specifier.imported.name === "vi") ||
            (specifier.imported.type === "StringLiteral" && specifier.imported.value === "vi"))
        )
          return true;
      }
    }
  }
  const unsafe = (value: Node, parent?: Node): boolean => {
    if (value.type === "Identifier" && namespaces.has(value.name)) {
      const safeMember =
        parent?.type === "MemberExpression" &&
        parent.object === value &&
        !parent.computed &&
        parent.property.type === "Identifier" &&
        parent.property.name === "onTestFinished";
      if (parent?.type !== "ImportNamespaceSpecifier" && !safeMember) return true;
    }
    if (value.type === "CallExpression") {
      const path = memberPath(value.callee);
      if (
        path &&
        (path[0] === "vi" ||
          path[0] === "jest" ||
          ["Object.assign", "Object.defineProperty", "Reflect.set"].includes(path.join(".")))
      )
        return true;
    }
    if (value.type === "AssignmentExpression" || value.type === "UpdateExpression") {
      const target = value.type === "AssignmentExpression" ? value.left : value.argument;
      const path = memberPath(target);
      if (path && (path.includes("expect") || path.includes("onTestFinished"))) return true;
    }
    return [...children(value)].some((child) => unsafe(child, value));
  };
  return unsafe(node);
}

function staticLoaderConfig(program: Node): boolean {
  const value = (node: Node): boolean => {
    if (["BooleanLiteral", "NumericLiteral", "NullLiteral"].includes(node.type)) return true;
    if (node.type === "ArrayExpression")
      return node.elements.every(
        (element) => element !== null && element.type !== "SpreadElement" && value(element),
      );
    if (node.type === "ObjectExpression") {
      return node.properties.every(
        (property) =>
          property.type === "ObjectProperty" &&
          !property.computed &&
          !property.shorthand &&
          value(property.value),
      );
    }
    return false;
  };
  if (program.type !== "Program" || program.body.length !== 1) return false;
  const statement = program.body[0];
  if (statement?.type === "ExportDefaultDeclaration") return value(statement.declaration);
  if (
    statement?.type === "ExpressionStatement" &&
    statement.expression.type === "AssignmentExpression" &&
    statement.expression.operator === "=" &&
    memberPath(statement.expression.left)?.join(".") === "module.exports"
  )
    return value(statement.expression.right);
  return false;
}

function scan(
  source: string,
  path: string,
  readModule: (specifier: string) => { path: string; source: string } | null,
  readProofModule: (
    specifier: string,
    mode: "import" | "require",
    loss?: boolean,
  ) => { path: string; source: string } | "external" | null,
  readProofConfig: (path: string) => string | null,
  collectLosses = false,
): Scan {
  const parsed = parseProof(source, path);
  if ("error" in parsed) return parsed;
  const { program, tokens } = parsed;
  const customAssertions = hasCustomAssertions(program);

  const aliases = new Map<string, string>();
  const namespaces = new Set<string>();
  const constants = new Map<string, Node | null>();
  const mutations = new Map<string, TableMutation[]>();
  const optionEscapes = new Set<string>();
  const scopeAt = new WeakMap<Node, ReadonlySet<string>>();
  const valueScopes = new WeakMap<Node, Node>();
  const mutable = new Set<string>();
  const topLevel = new Set<Node>(
    program.type === "Program"
      ? program.body.flatMap((statement) => {
          if (statement.type === "ExpressionStatement") return [statement.expression];
          if (statement.type === "VariableDeclaration") {
            return statement.declarations.flatMap((declaration) =>
              declaration.init ? [declaration.init] : [],
            );
          }
          return [];
        })
      : [],
  );
  const moduleBindings = new Map<string, { scope: Node; runner: boolean }[]>();
  const importedHelpers = new Map<string, string>();
  const pureHelpers = new Set<string>();
  const localModuleCache = new Map<string, ReturnType<typeof localModuleInfo>>();
  const inspectLocal = (module: { path: string; source: string }) => {
    if (!localModuleCache.has(module.path))
      localModuleCache.set(module.path, localModuleInfo(module));
    return localModuleCache.get(module.path);
  };
  const localNamespaces = new Map<string, Map<string, string>>();
  const registrationNames = new Set<string>();
  const runnerUses = new Set<string>();
  const potentialAliases = new Map<string, Set<string>>();
  const potentialAliasLines = new Map<string, number>();
  const localBindings = new Map<string, LocalBinding[]>();
  const declarations = new Map<string, number>();
  const errorClasses = new Map<string, Extract<Node, { type: "ClassDeclaration" }>>();
  let localContextExpectParameters = 0;
  let dynamicScope = false;
  const declare = (name: string) => declarations.set(name, (declarations.get(name) ?? 0) + 1);
  const recordPotentialAlias = (
    name: string,
    initializer: Node | null | undefined,
    line: number,
  ) => {
    const source = initializer && memberPath(initializer)?.[0];
    if (!source) return;
    const sources = potentialAliases.get(name) ?? new Set<string>();
    sources.add(source);
    potentialAliases.set(name, sources);
    potentialAliasLines.set(name, line);
  };
  const collectRegistrationNames = (node: Node) => {
    if (node.type === "VariableDeclaration") {
      for (const declaration of node.declarations) {
        if (declaration.id.type !== "Identifier") continue;
        recordPotentialAlias(
          declaration.id.name,
          declaration.init,
          declaration.loc?.start.line ?? 1,
        );
      }
    } else if (
      node.type === "AssignmentExpression" &&
      node.operator === "=" &&
      node.left.type === "Identifier"
    ) {
      recordPotentialAlias(node.left.name, node.right, node.loc?.start.line ?? 1);
    }
    if (
      node.type === "CallExpression" ||
      node.type === "OptionalCallExpression" ||
      node.type === "NewExpression"
    ) {
      const root = memberPath(node.callee)?.[0];
      if (root) runnerUses.add(root);
      for (const argument of node.arguments) {
        const name = memberPath(argument)?.[0];
        if (name) runnerUses.add(name);
        if (argument.type === "SpreadElement" && argument.argument.type === "ArrayExpression") {
          for (const element of argument.argument.elements) {
            const spread = element && memberPath(element)?.[0];
            if (spread) runnerUses.add(spread);
          }
        }
      }
    }
    if (
      node.type === "CallExpression" &&
      (node.arguments[0]?.type === "StringLiteral" ||
        node.arguments[0]?.type === "TemplateLiteral") &&
      node.arguments
        .slice(1)
        .some(
          (argument) =>
            argument.type === "ArrowFunctionExpression" ||
            argument.type === "FunctionExpression" ||
            argument.type === "Identifier",
        )
    ) {
      let callee: Node = node.callee;
      while (callee.type === "CallExpression") callee = callee.callee;
      const root = memberPath(callee)?.[0];
      if (root) registrationNames.add(root);
    }
    for (const child of children(node)) collectRegistrationNames(child);
  };
  collectRegistrationNames(program);
  let previousUses: number;
  do {
    previousUses = runnerUses.size;
    for (const [name, sources] of potentialAliases) {
      if (runnerUses.has(name)) for (const source of sources) runnerUses.add(source);
    }
  } while (runnerUses.size !== previousUses);
  let unresolvedRunnerLine: number | null = null;
  const unresolvedRunnerBindings: { name: string; owner: Fn | null }[] = [];
  const markUnresolvedRunner = (node: Node, name: string, owner: Fn | null) => {
    unresolvedRunnerLine ??= node.loc?.start.line ?? 1;
    unresolvedRunnerBindings.push({ name, owner });
  };
  for (const [name, sources] of potentialAliases) {
    if (runnerUses.has(name) && [...sources].some((source) => isApiName(source))) {
      unresolvedRunnerLine ??= potentialAliasLines.get(name) ?? 1;
      unresolvedRunnerBindings.push({ name, owner: null });
    }
  }
  const addModuleBinding = (name: string, scope: Node, runner: boolean) => {
    moduleBindings.set(name, [...(moduleBindings.get(name) ?? []), { scope, runner }]);
  };
  const collectModuleBindings = (node: Node, scope: Node = program, owner: Fn | null = null) => {
    const lexicalScope =
      node.type === "Program" ||
      node.type === "BlockStatement" ||
      node.type === "ForStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement" ||
      node.type === "CatchClause" ||
      node.type === "SwitchStatement"
        ? node
        : scope;
    const enclosing =
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
        ? node
        : owner;
    if (node.type === "ImportDeclaration") {
      const runnerLike = node.specifiers.some((specifier) => {
        if (specifier.type === "ImportNamespaceSpecifier") return true;
        if (isApiName(specifier.local.name) || registrationNames.has(specifier.local.name))
          return true;
        if (specifier.type !== "ImportSpecifier") return false;
        const name =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : specifier.imported.value;
        return isApiName(name);
      });
      const helperLike = node.specifiers.some((specifier) => runnerUses.has(specifier.local.name));
      const local =
        isLocalSpecifier(node.source.value) && (runnerLike || helperLike)
          ? readModule(node.source.value)
          : null;
      const info = local ? inspectLocal(local) : undefined;
      const localExports = info?.runners ?? new Map<string, string>();
      for (const specifier of node.specifiers) {
        const imported = specifier.type === "ImportSpecifier" ? specifier.imported : null;
        const name = imported?.type === "Identifier" ? imported.name : imported?.value;
        const exported = specifier.type === "ImportDefaultSpecifier" ? "default" : name;
        if (!RUNNERS.has(node.source.value) && !NODE_ASSERT.has(node.source.value)) {
          importedHelpers.set(
            specifier.local.name,
            JSON.stringify([local?.path ?? node.source.value, exported ?? "*"]),
          );
        }
        if (exported && info?.nonAsserting.has(exported)) pureHelpers.add(specifier.local.name);
        const localRunner = exported ? localExports.get(exported) : undefined;
        const localNamespace =
          isLocalSpecifier(node.source.value) && specifier.type === "ImportNamespaceSpecifier";
        if (localNamespace) {
          localNamespaces.set(specifier.local.name, localExports);
          if (localExports.size > 0) {
            namespaces.add(specifier.local.name);
            aliases.set(`${specifier.local.name}.*`, "local namespace");
            for (const [name, runner] of localExports) {
              aliases.set(`${specifier.local.name}.${name}`, runner);
            }
          }
        }
        const runner =
          Boolean(localRunner) ||
          (localNamespace && localExports.size > 0) ||
          (RUNNERS.has(node.source.value) &&
            (specifier.type === "ImportNamespaceSpecifier" ||
              (specifier.type === "ImportDefaultSpecifier" && node.source.value === "node:test") ||
              (name !== undefined && isApiName(name))));
        addModuleBinding(specifier.local.name, program, runner);
        if (localRunner) aliases.set(specifier.local.name, localRunner);
        if (
          !runner &&
          isLocalSpecifier(node.source.value) &&
          ((name !== undefined && isApiName(name)) ||
            isApiName(specifier.local.name) ||
            registrationNames.has(specifier.local.name))
        ) {
          markUnresolvedRunner(node, specifier.local.name, enclosing);
        }
        if (runner && !localRunner && specifier.type === "ImportDefaultSpecifier") {
          aliases.set(specifier.local.name, "test");
        }
      }
    } else if (node.type === "VariableDeclarator") {
      let init: Node | null | undefined = node.init;
      const member =
        init?.type === "MemberExpression" && !init.computed && init.property.type === "Identifier"
          ? init.property.name
          : undefined;
      if (init?.type === "MemberExpression") init = init.object;
      if (
        init?.type === "CallExpression" &&
        init.callee.type === "Identifier" &&
        init.callee.name === "require"
      ) {
        const source = init.arguments[0]?.type === "StringLiteral" ? init.arguments[0].value : null;
        if (node.id.type === "ObjectPattern") {
          for (const property of node.id.properties) {
            const name =
              property.type !== "ObjectProperty" || property.computed
                ? undefined
                : property.key.type === "Identifier"
                  ? property.key.name
                  : property.key.type === "StringLiteral"
                    ? property.key.value
                    : undefined;
            const target = property.type === "RestElement" ? property.argument : property.value;
            for (const local of parameterNames(target)) {
              const localModule =
                source &&
                isLocalSpecifier(source) &&
                ((name && isApiName(name)) || isApiName(local) || registrationNames.has(local))
                  ? readModule(source)
                  : null;
              const localRunner =
                localModule && name ? inspectLocal(localModule)?.runners.get(name) : undefined;
              const runner =
                Boolean(localRunner) ||
                (source !== null && RUNNERS.has(source) && name !== undefined && isApiName(name));
              addModuleBinding(local, lexicalScope, runner);
              if (runner && (localRunner || name))
                aliases.set(local, localRunner ?? name ?? "test");
              if (
                !runner &&
                ((source !== null && isLocalSpecifier(source)) ||
                  (source === null && runnerUses.has(local))) &&
                ((name && isApiName(name)) || isApiName(local) || registrationNames.has(local))
              ) {
                markUnresolvedRunner(node, local, enclosing);
              }
            }
          }
        } else {
          for (const local of parameterNames(node.id)) {
            const localModule =
              source &&
              isLocalSpecifier(source) &&
              ((member && isApiName(member)) || isApiName(local) || registrationNames.has(local))
                ? readModule(source)
                : null;
            const localRunner = localModule
              ? inspectLocal(localModule)?.runners.get(member ?? "default")
              : undefined;
            const runner =
              Boolean(localRunner) ||
              (source !== null &&
                RUNNERS.has(source) &&
                (member !== undefined ? isApiName(member) : source === "node:test"));
            addModuleBinding(local, lexicalScope, runner);
            if (runner) aliases.set(local, localRunner ?? member ?? "test");
            if (
              !runner &&
              ((source !== null && isLocalSpecifier(source)) ||
                (source === null && runnerUses.has(local))) &&
              ((member && isApiName(member)) || isApiName(local) || registrationNames.has(local))
            ) {
              markUnresolvedRunner(node, local, enclosing);
            }
          }
        }
      }
    }
    for (const child of children(node)) collectModuleBindings(child, lexicalScope, enclosing);
  };
  collectModuleBindings(program);
  const recordMutation = (
    target: Node,
    expression: Node,
    append: Node[] | null,
    shadowed: ReadonlySet<string>,
  ) => {
    let root = target;
    while (root.type === "MemberExpression" || root.type === "OptionalMemberExpression")
      root = root.object;
    if (root.type !== "Identifier" || shadowed.has(root.name)) return;
    const changes = mutations.get(root.name) ?? [];
    changes.push({ at: expression.start ?? 0, topLevel: topLevel.has(expression), append });
    mutations.set(root.name, changes);
  };
  const recordWrite = (target: Node, expression: Node, shadowed: ReadonlySet<string>) => {
    if (target.type === "Identifier") mutable.add(target.name);
    else if (target.type === "MemberExpression" || target.type === "OptionalMemberExpression") {
      recordMutation(target, expression, null, shadowed);
    } else if (target.type === "RestElement") recordWrite(target.argument, expression, shadowed);
    else if (target.type === "AssignmentPattern") recordWrite(target.left, expression, shadowed);
    else if (target.type === "ArrayPattern") {
      for (const element of target.elements)
        if (element) recordWrite(element, expression, shadowed);
    } else if (target.type === "ObjectPattern") {
      for (const property of target.properties) {
        recordWrite(
          property.type === "RestElement" ? property.argument : property.value,
          expression,
          shadowed,
        );
      }
    }
  };
  const bindings: AssertionBindings = {
    expect: new Set(["expect"]),
    assert: new Set(["assert"]),
    nodeAssert: new Set(),
    assertFunctions: new Map(),
  };
  const functions = new Map<string, Fn | null>();
  const collect = (
    node: Node,
    inherited: ReadonlySet<string> = new Set(),
    scope: Node = program,
  ) => {
    const parameterShadowed = new Set(inherited);
    if (node.type === "WithStatement" || (node.type === "Identifier" && node.name === "eval"))
      dynamicScope = true;
    const lexicalScope =
      node.type === "Program" ||
      node.type === "BlockStatement" ||
      node.type === "ForStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement" ||
      node.type === "CatchClause" ||
      node.type === "SwitchStatement"
        ? node
        : scope;
    if (node.type === "VariableDeclarator") {
      for (const name of parameterNames(node.id)) declare(name);
    } else if (node.type === "ImportDeclaration") {
      for (const specifier of node.specifiers) declare(specifier.local.name);
    } else if (node.type === "CatchClause" && node.param) {
      for (const name of parameterNames(node.param)) declare(name);
    } else if (
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ClassDeclaration" ||
        node.type === "ClassExpression") &&
      node.id
    ) {
      declare(node.id.name);
      if (node.type === "ClassDeclaration" && lexicalScope === program)
        errorClasses.set(node.id.name, node);
    }
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      const contextExpect = node.params.some(
        (param) =>
          param.type === "ObjectPattern" &&
          param.properties.some(
            (property) =>
              property.type === "ObjectProperty" &&
              !property.computed &&
              property.key.type === "Identifier" &&
              property.key.name === "expect" &&
              property.value.type === "Identifier" &&
              property.value.name === "expect",
          ),
      );
      const directExpectUses = (value: Node, parent?: Node): boolean => {
        if (value.type === "Identifier" && value.name === "expect")
          return parent?.type === "CallExpression" && parent.callee === value;
        return [...children(value)].every((child) => directExpectUses(child, value));
      };
      for (const param of node.params)
        for (const name of parameterNames(param)) {
          parameterShadowed.add(name);
          declare(name);
          if (name === "expect" && contextExpect && directExpectUses(node.body))
            localContextExpectParameters++;
        }
    }
    const shadowed = new Set(parameterShadowed);
    for (const [name, bindings] of moduleBindings) {
      const nearest = bindings
        .filter(
          ({ scope }) =>
            scope.start != null &&
            scope.end != null &&
            node.start != null &&
            node.end != null &&
            scope.start <= node.start &&
            node.end <= scope.end,
        )
        .sort(
          (a, b) =>
            (a.scope.end ?? 0) - (a.scope.start ?? 0) - ((b.scope.end ?? 0) - (b.scope.start ?? 0)),
        )[0];
      if (nearest && !nearest.runner) shadowed.add(name);
      else if (!nearest && aliases.has(name) && !isApiName(name)) shadowed.add(name);
    }
    if (node.type === "VariableDeclarator" && node.init?.type === "Identifier") {
      recordMutation(node.init, node, null, shadowed);
    }
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
      const member = node.callee;
      const method =
        !member.computed && member.property.type === "Identifier" ? member.property.name : null;
      if (method === null || MUTATING_ARRAY_METHODS.has(method)) {
        const reorder =
          member.object.type === "Identifier" &&
          topLevel.has(node) &&
          ((method === "reverse" && node.arguments.length === 0) ||
            (method === "sort" && numericSort(node.arguments, constants.get(member.object.name))));
        const append = reorder
          ? []
          : method === "push" &&
              member.object.type === "Identifier" &&
              topLevel.has(node) &&
              node.arguments.every(
                (argument) =>
                  argument.type !== "SpreadElement" && argument.type !== "ArgumentPlaceholder",
              )
            ? node.arguments
            : null;
        recordMutation(member.object, node, append, shadowed);
      }
    }
    if (
      node.type === "ImportDeclaration" &&
      node.specifiers.some((specifier) => specifier.local.name === "Object")
    ) {
      constants.set("Object", null);
    }
    if (node.type === "FunctionDeclaration" && node.id?.name === "Object")
      constants.set("Object", null);
    scopeAt.set(node, shadowed);
    if (
      node.type === "CallExpression" ||
      node.type === "OptionalCallExpression" ||
      node.type === "NewExpression"
    ) {
      const callee = node.callee;
      const registersTable =
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier" &&
        (callee.property.name === "each" || callee.property.name === "for");
      const freezesTable =
        memberPath(callee)?.join(".") === "Object.freeze" &&
        !shadowed.has("Object") &&
        !constants.has("Object");
      const registersTest = resolveApi(
        node.callee,
        aliases,
        namespaces,
        constants,
        mutations,
        shadowed,
        valueScopes,
      );
      if (!registersTable && !freezesTable && !registersTest) {
        for (const argument of node.arguments) {
          if (argument.type !== "Identifier" || shadowed.has(argument.name)) continue;
          if (topLevel.has(node)) recordMutation(argument, node, null, shadowed);
          else optionEscapes.add(argument.name);
        }
      }
    } else if (node.type === "AssignmentExpression") {
      recordWrite(node.left, node, shadowed);
    } else if (node.type === "ForOfStatement" || node.type === "ForInStatement") {
      recordWrite(node.left, node, shadowed);
    } else if (node.type === "UpdateExpression" && node.argument.type === "MemberExpression") {
      recordMutation(node.argument, node, null, shadowed);
    } else if (node.type === "UpdateExpression" && node.argument.type === "Identifier") {
      mutable.add(node.argument.name);
    } else if (
      node.type === "UnaryExpression" &&
      node.operator === "delete" &&
      node.argument.type === "MemberExpression"
    ) {
      recordMutation(node.argument, node, null, shadowed);
    }
    if (node.type === "VariableDeclaration") {
      for (const declaration of node.declarations) {
        if (declaration.id.type !== "Identifier") continue;
        const name = declaration.id.name;
        localBindings.set(name, [
          ...(localBindings.get(name) ?? []),
          {
            scope: lexicalScope,
            initializer: declaration.init ?? null,
            source:
              node.kind === "const" && declaration.init
                ? (memberPath(declaration.init) ?? null)
                : null,
          },
        ]);
        if (node.kind === "var") mutable.add(name);
        if (declaration.init) valueScopes.set(declaration.init, lexicalScope);
        constants.set(
          name,
          constants.has(name) || node.kind === "var" ? null : (declaration.init ?? null),
        );
      }
    }
    if (node.type === "ImportDeclaration" && RUNNERS.has(node.source.value)) {
      for (const specifier of node.specifiers) {
        if (specifier.type === "ImportNamespaceSpecifier") {
          namespaces.add(specifier.local.name);
          bindings.expect.add(`${specifier.local.name}.expect`);
          bindings.assert.add(`${specifier.local.name}.assert`);
        }
        if (specifier.type !== "ImportSpecifier") continue;
        const { imported } = specifier;
        const name = imported.type === "Identifier" ? imported.name : imported.value;
        if (isApiName(name)) aliases.set(specifier.local.name, name);
        if (name === "expect") bindings.expect.add(specifier.local.name);
        if (name === "assert") bindings.assert.add(specifier.local.name);
      }
    } else if (node.type === "ImportDeclaration" && NODE_ASSERT.has(node.source.value)) {
      for (const specifier of node.specifiers) {
        if (specifier.type !== "ImportSpecifier") {
          bindings.assert.add(specifier.local.name);
          bindings.nodeAssert.add(specifier.local.name);
          continue;
        }
        const name =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : specifier.imported.value;
        if (NODE_ASSERT_FUNCTIONS.has(name))
          bindings.assertFunctions.set(specifier.local.name, name);
        if (name === "strict") {
          bindings.assert.add(specifier.local.name);
          bindings.nodeAssert.add(specifier.local.name);
        }
      }
    } else if (
      node.type === "VariableDeclarator" &&
      node.id.type === "ObjectPattern" &&
      node.init?.type === "CallExpression" &&
      node.init.callee.type === "Identifier" &&
      node.init.callee.name === "require" &&
      node.init.arguments[0]?.type === "StringLiteral" &&
      RUNNERS.has(node.init.arguments[0].value)
    ) {
      for (const property of node.id.properties) {
        if (
          property.type === "ObjectProperty" &&
          property.key.type === "Identifier" &&
          property.value.type === "Identifier" &&
          isApiName(property.key.name)
        ) {
          aliases.set(property.value.name, property.key.name);
        }
        if (
          property.type === "ObjectProperty" &&
          property.key.type === "Identifier" &&
          property.value.type === "Identifier"
        ) {
          if (property.key.name === "expect") bindings.expect.add(property.value.name);
          if (property.key.name === "assert") bindings.assert.add(property.value.name);
        }
      }
    } else if (node.type === "FunctionDeclaration" && node.id) {
      valueScopes.set(node, lexicalScope);
      define(functions, node.id.name, node);
    } else if (
      node.type === "VariableDeclarator" &&
      node.id.type === "Identifier" &&
      (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression")
    ) {
      define(functions, node.id.name, node.init);
    }
    for (const child of children(node)) collect(child, parameterShadowed, lexicalScope);
  };
  collect(program);
  for (const name of mutable) {
    if (functions.has(name)) functions.set(name, null);
    if (constants.has(name)) constants.set(name, null);
  }
  const imports = program.type === "Program" ? program.body : [];
  const expectImports = imports.flatMap((statement) =>
    statement.type === "ImportDeclaration"
      ? statement.specifiers
          .filter((specifier) => specifier.local.name === "expect")
          .map((specifier) => ({ specifier, source: statement.source.value }))
      : [],
  );
  const requireExpect = imports.some(
    (statement) =>
      statement.type === "VariableDeclaration" &&
      statement.kind === "const" &&
      statement.declarations.some(
        (declaration) =>
          declaration.id.type === "ObjectPattern" &&
          declaration.id.properties.some(
            (property) =>
              property.type === "ObjectProperty" &&
              !property.computed &&
              property.key.type === "Identifier" &&
              property.key.name === "expect" &&
              property.value.type === "Identifier" &&
              property.value.name === "expect",
          ) &&
          declaration.init?.type === "CallExpression" &&
          declaration.init.callee.type === "Identifier" &&
          declaration.init.callee.name === "require" &&
          declaration.init.arguments.length === 1 &&
          declaration.init.arguments[0]?.type === "StringLiteral" &&
          declaration.init.arguments[0].value === "@jest/globals",
      ),
  );
  const trustedExpect =
    !dynamicScope &&
    !hasUnsafeRunnerMutation(program) &&
    !mutable.has("expect") &&
    !constants.has("expect") &&
    !functions.has("expect") &&
    (expectImports.length === 0
      ? !declarations.has("expect") ||
        (requireExpect && declarations.get("expect") === 1 && !declarations.has("require"))
      : expectImports.length === 1 &&
        declarations.get("expect") === 1 + localContextExpectParameters &&
        expectImports[0]?.specifier.type === "ImportSpecifier" &&
        expectImports[0].specifier.imported.type === "Identifier" &&
        expectImports[0].specifier.imported.name === "expect" &&
        ["vitest", "@jest/globals", "bun:test"].includes(expectImports[0].source));
  const vitestTests = new Set(
    imports.flatMap((statement) =>
      statement.type === "ImportDeclaration" && statement.source.value === "vitest"
        ? statement.specifiers.flatMap((specifier) =>
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            (specifier.imported.name === "test" || specifier.imported.name === "it")
              ? [specifier.local.name]
              : [],
          )
        : [],
    ),
  );
  const completionBindings = new Set(
    imports.flatMap((statement) =>
      statement.type === "ImportDeclaration" && statement.source.value === "vitest"
        ? statement.specifiers.flatMap((specifier) =>
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "onTestFinished" &&
            declarations.get(specifier.local.name) === 1 &&
            !mutable.has(specifier.local.name) &&
            !constants.has(specifier.local.name) &&
            !functions.has(specifier.local.name)
              ? [specifier.local.name]
              : [],
          )
        : [],
    ),
  );

  const wrapperApis = new WeakMap<Node, string>();
  const wrappers: {
    call: Extract<Node, { type: "CallExpression" | "OptionalCallExpression" | "NewExpression" }>;
    fn: Fn | null;
    parameters: Map<string, string>;
    uncertain: boolean;
  }[] = [];
  const references = new Map<string, number>();
  const runnerReference = (
    node: Node,
    seen: Set<Node> = new Set(),
  ): { api: Api; uncertain: boolean } | undefined => {
    if (seen.has(node)) return undefined;
    seen.add(node);
    if (
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion" ||
      node.type === "TSNonNullExpression" ||
      node.type === "ParenthesizedExpression"
    ) {
      return runnerReference(node.expression, seen);
    }
    if (node.type !== "Identifier" && node.type !== "MemberExpression") return undefined;
    const api = resolveApi(
      node,
      aliases,
      namespaces,
      constants,
      mutations,
      scopeAt.get(node),
      valueScopes,
    );
    if (api) {
      const root = memberPath(node)?.[0];
      const uncertain =
        root !== undefined &&
        (mutable.has(root) ||
          (!aliases.has(root) &&
            !namespaces.has(root) &&
            (constants.has(root) || functions.has(root))));
      return { api, uncertain };
    }
    if (node.type !== "Identifier" || scopeAt.get(node)?.has(node.name)) return undefined;
    const value = constants.get(node.name);
    return value && inScope(value, node, valueScopes) ? runnerReference(value, seen) : undefined;
  };
  const collectWrappers = (node: Node) => {
    if (node.type === "Identifier") {
      references.set(node.name, (references.get(node.name) ?? 0) + 1);
    }
    if (node.type === "MemberExpression") {
      const path = memberPath(node);
      const root = path?.[0];
      const local = root && localNamespaces.get(root);
      if (root && local && path?.[1] && isApiName(path[1]) && !local.has(path[1])) {
        markUnresolvedRunner(node, root, null);
      }
    }
    if (
      (node.type === "CallExpression" ||
        node.type === "OptionalCallExpression" ||
        node.type === "NewExpression") &&
      !resolveApi(
        node.callee,
        aliases,
        namespaces,
        constants,
        mutations,
        scopeAt.get(node.callee),
        valueScopes,
      )
    ) {
      const runnerArgs = node.arguments.map((arg) => {
        if (arg.type === "SpreadElement" && arg.argument.type === "ArrayExpression") {
          const runner = arg.argument.elements
            .map((element) => element && runnerReference(element))
            .find(Boolean);
          return runner ? { ...runner, arg, spread: true } : undefined;
        }
        const runner = runnerReference(arg);
        return runner ? { ...runner, arg, spread: false } : undefined;
      });
      if (runnerArgs.some(Boolean)) {
        const value = resolveValue(
          node.callee,
          functions,
          constants,
          new Set(),
          scopeAt.get(node.callee),
          valueScopes,
        );
        const fn = value.kind === "function" ? value.fn : null;
        const parameters = new Map<string, string>();
        let uncertain = false;
        runnerArgs.forEach((runner, index) => {
          if (!runner) return;
          const param = fn?.params[index];
          if (
            runner.spread ||
            runner.uncertain ||
            param?.type !== "Identifier" ||
            runner.api.skip ||
            runner.api.only ||
            runner.api.each ||
            (runner.arg.type === "Identifier" && mutable.has(runner.arg.name))
          ) {
            uncertain = true;
          } else {
            parameters.set(param.name, runner.api.suite ? "describe" : "test");
          }
        });
        wrappers.push({ call: node, fn, parameters, uncertain });
      }
    }
    for (const child of children(node)) collectWrappers(child);
  };
  collectWrappers(program);
  let unknownRegistrations = false;
  for (const wrapper of wrappers) {
    const { call, fn, parameters, uncertain } = wrapper;
    const name = call.callee.type === "Identifier" ? call.callee.name : null;
    const direct =
      !uncertain &&
      call.type === "CallExpression" &&
      name !== null &&
      references.get(name) === 2 &&
      topLevel.has(call) &&
      fn?.type === "FunctionDeclaration" &&
      !fn.async &&
      !fn.generator &&
      program.type === "Program" &&
      program.body.includes(fn) &&
      fn.body.body.every((statement) => {
        if (
          statement.type !== "ExpressionStatement" ||
          statement.expression.type !== "CallExpression"
        )
          return false;
        const registration = statement.expression;
        const callback = registration.arguments[1];
        return (
          registration.callee.type === "Identifier" &&
          parameters.has(registration.callee.name) &&
          registration.arguments.length === 2 &&
          registration.arguments[0]?.type === "StringLiteral" &&
          (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression")
        );
      });
    if (!direct || !fn) {
      unknownRegistrations = true;
      continue;
    }
    for (const statement of fn.body.body) {
      if (
        statement.type !== "ExpressionStatement" ||
        statement.expression.type !== "CallExpression"
      )
        continue;
      const registration = statement.expression;
      if (registration.callee.type === "Identifier") {
        const name = parameters.get(registration.callee.name);
        if (name) wrapperApis.set(registration, name);
      }
    }
  }

  const registered = new Set<Node>();
  const register = (node: Node) => {
    if (
      node.type === "CallExpression" &&
      resolveApi(
        node.callee,
        aliases,
        namespaces,
        constants,
        mutations,
        scopeAt.get(node.callee),
        valueScopes,
        wrapperApis.get(node),
      )
    ) {
      for (const arg of node.arguments) {
        const value = resolveValue(
          arg,
          functions,
          constants,
          new Set(),
          scopeAt.get(arg),
          valueScopes,
        );
        if (value.kind === "function") registered.add(value.fn);
      }
    }
    for (const child of children(node)) register(child);
  };
  register(program);

  const testBodies = new Set<Node>();
  const testCalls = new Set<Node>();
  const suite: Suite = {
    blocks: [],
    tests: [],
    conditionalGroups: [],
    wrapperLine: wrappers[0]?.call.loc?.start.line ?? (wrappers.length ? 1 : null),
    generatedLine: null,
    conditionalLine: null,
    generated: [],
    unresolvedRunnerLine,
    unknownRegistrations:
      unknownRegistrations ||
      unresolvedRunnerBindings.some(
        ({ name, owner }) =>
          runnerUses.has(name) &&
          (owner?.type !== "FunctionDeclaration" ||
            !owner.id ||
            program.type !== "Program" ||
            !program.body.includes(owner) ||
            (references.get(owner.id.name) ?? 0) > 1),
      ),
  };
  const text = (node: Node) => source.slice(node.start ?? 0, node.end ?? 0);
  const executedSuiteCallbacks = new WeakSet<Node>();
  const abrupt = (node: Node, insideBreakable = false): boolean => {
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "ObjectMethod" ||
      node.type === "ClassMethod" ||
      node.type === "ClassPrivateMethod"
    )
      return false;
    if (node.type === "ReturnStatement" || node.type === "ThrowStatement") return true;
    if (node.type === "BreakStatement" || node.type === "ContinueStatement")
      return !insideBreakable || node.label !== null;
    const breakable =
      insideBreakable ||
      node.type === "ForStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement" ||
      node.type === "WhileStatement" ||
      node.type === "DoWhileStatement" ||
      node.type === "SwitchStatement";
    return [...children(node)].some((child) => abrupt(child, breakable));
  };
  const precededByAbrupt = (target: Node): boolean => {
    const start = target.start;
    const end = target.end;
    if (start == null || end == null) return true;
    const find = (node: Node): boolean => {
      if (node.start == null || node.end == null || node.start > start || node.end < end)
        return false;
      if (
        node.type === "ObjectMethod" ||
        node.type === "ClassMethod" ||
        node.type === "ClassPrivateMethod" ||
        ((node.type === "FunctionDeclaration" ||
          node.type === "FunctionExpression" ||
          node.type === "ArrowFunctionExpression") &&
          !executedSuiteCallbacks.has(node))
      )
        return true;
      if (
        node !== target &&
        (node.type === "SwitchStatement" ||
          node.type === "TryStatement" ||
          node.type === "CatchClause" ||
          node.type === "ConditionalExpression" ||
          node.type === "LogicalExpression" ||
          node.type === "OptionalCallExpression" ||
          node.type === "OptionalMemberExpression" ||
          (node.type === "AssignmentExpression" && ["&&=", "||=", "??="].includes(node.operator)))
      )
        return true;
      if (
        (node.type === "Program" || node.type === "BlockStatement") &&
        node.body.some((statement) => (statement.end ?? Infinity) <= start && abrupt(statement))
      )
        return true;
      return [...children(node)].some(find);
    };
    return find(program);
  };

  const visit = (
    node: Node,
    chain: Block[],
    generated: Node | null = null,
    conditional = false,
    guarded = false,
  ) => {
    if (node.type === "Program" || node.type === "BlockStatement") {
      let afterAbrupt = guarded;
      for (const statement of node.body) {
        if (!registered.has(statement))
          visit(statement, chain, generated, conditional, afterAbrupt);
        afterAbrupt ||= abrupt(statement);
      }
      return;
    }
    if (node.type === "IfStatement") {
      const truth = literalTruthiness(node.test);
      visit(node.test, chain, generated, conditional, guarded);
      const start = suite.tests.length;
      if (truth !== false && !registered.has(node.consequent)) {
        visit(node.consequent, chain, generated, true, guarded);
      }
      const split = suite.tests.length;
      if (truth !== true && node.alternate && !registered.has(node.alternate)) {
        visit(node.alternate, chain, generated, true, guarded);
      }
      const direct = (branch: Node) => {
        const statements = branch.type === "BlockStatement" ? branch.body : [branch];
        return (
          statements.length > 0 &&
          statements.every((statement) => {
            if (
              statement.type !== "ExpressionStatement" ||
              statement.expression.type !== "CallExpression"
            )
              return false;
            const api = resolveApi(
              statement.expression.callee,
              aliases,
              namespaces,
              constants,
              mutations,
              scopeAt.get(statement.expression.callee),
              valueScopes,
            );
            return api && !api.suite && !api.each;
          })
        );
      };
      if (
        truth === null &&
        !conditional &&
        !generated &&
        node.alternate &&
        direct(node.consequent) &&
        direct(node.alternate) &&
        !precededByAbrupt(node)
      ) {
        const runnable = (test: TestCase) =>
          !test.virtual &&
          !isDefinitelySkipped(test) &&
          !test.chain.some((block) => block.skipMayRun);
        const consequent = suite.tests.slice(start, split).filter(runnable);
        const alternate = suite.tests.slice(split).filter(runnable);
        if (consequent.length && alternate.length) {
          suite.conditionalGroups.push({
            line: node.loc?.start.line ?? 1,
            branches: [consequent, alternate],
          });
        }
      }
      return;
    }
    if (
      node.type === "ForStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement" ||
      node.type === "WhileStatement" ||
      node.type === "DoWhileStatement"
    ) {
      for (const child of children(node))
        if (!registered.has(child)) visit(child, chain, generated ?? node, conditional, guarded);
      return;
    }
    const api =
      node.type === "CallExpression"
        ? resolveApi(
            node.callee,
            aliases,
            namespaces,
            constants,
            mutations,
            scopeAt.get(node.callee),
            valueScopes,
            wrapperApis.get(node),
            topLevel.has(node),
          )
        : undefined;
    const title = node.type === "CallExpression" ? node.arguments[0] : undefined;
    if (node.type !== "CallExpression" || !api || !title) {
      const iteration =
        node.type === "CallExpression" &&
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier" &&
        CALLBACK_METHODS.has(node.callee.property.name);
      const guardedChild =
        guarded ||
        node.type === "SwitchStatement" ||
        node.type === "TryStatement" ||
        node.type === "CatchClause" ||
        node.type === "ConditionalExpression" ||
        node.type === "LogicalExpression" ||
        node.type === "OptionalCallExpression" ||
        node.type === "OptionalMemberExpression" ||
        (node.type === "AssignmentExpression" && ["&&=", "||=", "??="].includes(node.operator));
      for (const child of children(node)) {
        if (!registered.has(child))
          visit(child, chain, generated ?? (iteration ? node : null), conditional, guardedChild);
      }
      return;
    }
    const name = titleText(title, text);
    const id = [...chain.map((block) => block.id), name].join(" › ");
    let directCallee: Node = node.callee;
    let indirectCallee = false;
    while (
      directCallee.type === "CallExpression" ||
      directCallee.type === "TaggedTemplateExpression" ||
      directCallee.type === "MemberExpression"
    ) {
      if (directCallee.type === "CallExpression") {
        if (
          directCallee.callee.type === "MemberExpression" &&
          directCallee.callee.property.type === "Identifier" &&
          (directCallee.callee.property.name === "each" ||
            directCallee.callee.property.name === "for")
        ) {
          const table = stripType(directCallee.arguments[0]);
          if (
            table?.type !== "ArrayExpression" ||
            table.elements.some(
              (row) => !row || row.type === "SpreadElement" || staticValue(row) === null,
            )
          )
            indirectCallee = true;
        } else indirectCallee = true;
        directCallee = directCallee.callee;
      } else if (directCallee.type === "TaggedTemplateExpression") {
        if (taggedRows(directCallee.quasi).signature === null) indirectCallee = true;
        directCallee = directCallee.tag;
      } else {
        if (
          directCallee.computed ||
          directCallee.property.type !== "Identifier" ||
          directCallee.property.name === "skipIf" ||
          directCallee.property.name === "runIf"
        )
          indirectCallee = true;
        directCallee = directCallee.object;
      }
    }
    const root = directCallee.type === "Identifier" ? directCallee.name : "";
    const indirect =
      indirectCallee ||
      !isApiName(root) ||
      (aliases.has(root) && aliases.get(root) !== root) ||
      importedHelpers.has(root) ||
      constants.has(root) ||
      functions.has(root) ||
      wrapperApis.has(node) ||
      Boolean(generated) ||
      conditional ||
      title.type !== "StringLiteral" ||
      chain.some((parent) => parent.indirect) ||
      node.arguments
        .slice(1)
        .some(
          (argument) =>
            argument.type !== "ArrowFunctionExpression" &&
            argument.type !== "FunctionExpression" &&
            argument.type !== "ObjectExpression" &&
            argument.type !== "NumericLiteral",
        );
    if (!indirect) conditional ||= guarded;
    if (conditional) suite.conditionalLine ??= node.loc?.start.line ?? 1;
    const block: Block = {
      id,
      proofTitle: title.type === "StringLiteral" ? title.value : null,
      parent: chain.at(-1) ?? null,
      line: node.loc?.start.line ?? 1,
      conditional,
      indirect: indirect || conditional,
      ...api,
    };
    const rest = node.arguments.slice(1);
    const values = rest.map((arg): ResolvedValue => {
      const value = resolveValue(
        arg,
        functions,
        constants,
        new Set(),
        scopeAt.get(arg),
        valueScopes,
      );
      if (
        value.kind === "options" &&
        value.references.some(
          (name) =>
            optionEscapes.has(name) ||
            (mutations.get(name) ?? []).some(
              (change) => !change.topLevel || !topLevel.has(node) || change.at < (node.start ?? 0),
            ),
        )
      )
        return { kind: "unknown" };
      return value;
    });
    const callable = values.findLast((value) => value.kind === "function");
    const callback =
      callable?.kind === "function"
        ? callable.fn
        : values.some((value) => value.kind === "unknown")
          ? null
          : undefined;
    if (!api.suite && node.loc) {
      if (callback) block.proofRegistration = proofShape(node, new Set([callback.body]));
      block.registration = { startLine: node.loc.start.line, endLine: node.loc.end.line };
      block.registrationKey = `${node.start}:${node.end}`;
    }
    const resolvedOptions = values.find((value) => value.kind === "options");
    const options = resolvedOptions?.kind === "options" ? resolvedOptions.object : undefined;
    if (callback && values.some((value) => value.kind === "unknown")) {
      block.unverified = ["test options"];
    }
    if (options) {
      let skipOption: boolean | undefined;
      let todoOption: boolean | undefined;
      let onlyOption: boolean | undefined;
      if (
        options.properties.some(
          (property) => property.type === "SpreadElement" || property.computed,
        )
      ) {
        block.unverified = ["test options"];
      }
      for (const property of options.properties) {
        if (
          property.type === "ObjectProperty" &&
          !property.computed &&
          (property.key.type === "Identifier" || property.key.type === "StringLiteral")
        ) {
          const key = property.key.type === "Identifier" ? property.key.name : property.key.value;
          if (key !== "skip" && key !== "todo" && key !== "only") continue;
          if (property.value.type !== "BooleanLiteral") {
            block.unverified = ["test options"];
            if (key !== "only") {
              block.skip ??= `${key} option`;
              block.skipMayRun = true;
            }
          } else if (key === "skip") skipOption = property.value.value;
          else if (key === "todo") todoOption = property.value.value;
          else onlyOption = property.value.value;
        }
      }
      if (!api.suite && skipOption === false && !block.skip?.endsWith(".todo")) {
        block.skip = null;
        block.skipMayRun = false;
      }
      if (!api.suite && todoOption === false && block.skip?.endsWith(".todo")) {
        block.skip = null;
        block.skipMayRun = false;
      }
      if (skipOption || todoOption) {
        block.skip = todoOption ? "todo option" : "skip option";
        block.skipMayRun = false;
      }
      if (onlyOption) block.only ??= "only option";
      else if (onlyOption === false && !api.suite) block.only = null;
    }
    if (!api.suite && block.skip && block.unverified) block.skipMayRun = true;
    if (block.only && block.unverified) block.only = null;
    if (!api.suite && callback === undefined) block.skip ??= "test without callback";
    const contextIndex = api.each?.label.endsWith(".for") ? 1 : 0;
    const contextParam = callback?.params[contextIndex];
    const context = contextParam?.type === "Identifier" ? contextParam.name : null;
    if (!api.suite) {
      testCalls.add(node);
      if (callback) testBodies.add(callback.body);
    }
    if (!api.suite && callback && !block.skip) {
      const skip = runtimeSkip(callback, context, contextIndex);
      if (skip) {
        block.skip = skip.label;
        block.skipMayRun = skip.mayRun;
        block.indirect = true;
      }
    }
    const testCounts = (virtual = false) =>
      callback === null
        ? null
        : callback
          ? measure(
              callback.body,
              context,
              callback.params,
              contextIndex,
              bindings,
              importedHelpers,
              localBindings,
              pureHelpers,
              functions,
              constants,
              mutations,
              valueScopes,
              tokens,
              virtual,
              customAssertions,
              declarations,
              errorClasses,
              mutable,
              dynamicScope,
              trustedExpect,
              completionBindings,
              vitestTests.has(root) && !hasUnsafeRunnerMutation(program),
            )
          : {
              assertions: 0,
              strict: 0,
              loose: 0,
              unverified: new Set<string>(),
              imports: new Map<string, string>(),
              indirect: false,
              proofTokens: [],
              proofBody: null,
              proofContext: null,
              lossContext: null,
              proofWrites: true,
              lossMatchers: [],
              lossSafe: false,
              opaqueMatchers: [],
              matchers: [],
            };
    const addRows = (rows: GeneratedRow[], parameterized: boolean) => {
      const counts = testCounts(true);
      for (const row of rows) {
        const rowName = row.title ?? `${name} [row ${row.index}]`;
        const rowId = [...chain.map((item) => item.id), rowName].join(" › ");
        const rowBlock: Block = {
          ...block,
          id: rowId,
          proofTitle: null,
          each: null,
          rowValue: row.value,
          rowIndex: row.index,
          rowGroup: node.start ?? 0,
          rowKind: parameterized ? api.each?.label : generated?.type,
          rowTitleUnknown: row.title === null,
        };
        suite.blocks.push(rowBlock);
        suite.tests.push({
          id: rowId,
          title: rowName,
          line: block.line,
          callback: callback ?? null,
          body:
            callback && row.value !== null
              ? JSON.stringify([text(callback.body).replace(/\s+/g, " "), row.value])
              : null,
          counts,
          chain: [...chain, rowBlock],
          virtual: true,
          conditional,
          parameterized: parameterized
            ? {
                group: node.start ?? 0,
                template: id,
                title: name,
                block,
                body: callback ? text(callback.body).replace(/\s+/g, " ") : null,
              }
            : undefined,
        });
      }
    };
    if (generated) {
      suite.generatedLine ??= node.loc?.start.line ?? 1;
      const rows =
        api.suite || api.each
          ? null
          : generatedRows(generated, node, constants, mutations, valueScopes);
      if (
        rows &&
        callback !== null &&
        !block.unverified &&
        rows.every((row) => row.title !== null)
      ) {
        addRows(rows, false);
        return;
      }
      const skipped = [...chain, block].find((item) => item.skip && !item.skipMayRun)?.skip ?? null;
      const skipMayRun = skipped === null && [...chain, block].some((item) => item.skipMayRun);
      const table =
        generated.type === "ForOfStatement"
          ? generated.right
          : generated.type === "CallExpression" && generated.callee.type === "MemberExpression"
            ? generated.callee.object
            : null;
      const input = table?.type === "Identifier" ? constants.get(table.name) : null;
      const inputImport = table?.type === "Identifier" ? importedHelpers.get(table.name) : null;
      const changes =
        table?.type === "Identifier"
          ? (mutations.get(table.name) ?? []).map((change) => ({
              before: change.at < (generated.start ?? 0),
              topLevel: change.topLevel,
              append: change.append,
            }))
          : [];
      suite.generated.push({
        signature: JSON.stringify([generated, node, input, inputImport, changes], (key, value) =>
          key === "start" || key === "end" || SKIPPED_KEYS.has(key) ? undefined : value,
        ),
        rows,
        title: !api.suite && title.type === "StringLiteral" ? title.value : null,
        scope: chain.map((item) => item.id).join(" › "),
        skip: skipped,
        skipMayRun,
      });
      return;
    }
    if (
      !api.suite &&
      api.each?.signature !== null &&
      api.each &&
      callback !== null &&
      !block.unverified
    ) {
      const rows = parameterizedRows(node, constants, mutations, valueScopes);
      if (rows) {
        if (rows.some((row) => row.title === null)) {
          block.unverified = [...(block.unverified ?? []), "parameterized table"];
        }
        addRows(rows, true);
        return;
      }
      if (
        node.callee.type === "CallExpression" &&
        node.callee.arguments[0]?.type === "ArrayExpression"
      ) {
        block.unverified = [...(block.unverified ?? []), "parameterized table"];
      }
    }
    suite.blocks.push(block);
    if (api.suite) {
      if (callback === null) block.callbackUnknown = true;
      if (callback) {
        block.suiteCallback = callback;
        executedSuiteCallbacks.add(callback);
        visit(callback.body, [...chain, block], generated, conditional, guarded);
      }
      return;
    }
    suite.tests.push({
      id,
      title: name,
      line: block.line,
      callback: callback ?? null,
      body: callback ? text(callback.body).replace(/\s+/g, " ") : null,
      counts: testCounts(),
      chain: [...chain, block],
      conditional,
    });
  };
  visit(program, []);
  const excluded = new Set([...testBodies, ...testCalls]);
  const ranges = [...excluded]
    .filter((body) => body.start != null && body.end != null)
    .map((body) => ({ start: body.start as number, end: body.end as number }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let range = 0;
  const outerTokens = tokens.filter((token) => {
    while (ranges[range] && (ranges[range]?.end ?? 0) <= token.start) range++;
    const current = ranges[range];
    return !current || token.start < current.start || token.end > current.end;
  });
  const modules: unknown[] = [];
  const lossModules: unknown[] = [];
  const configuration = readProofConfig(path);
  const external = (specifier: string, mode: "import" | "require") =>
    readProofModule(specifier, mode) === "external";
  let complete =
    configuration !== null &&
    ranges.length === excluded.size &&
    !customAssertions &&
    !hasModuleDependency(program, false, external);
  let lossComplete =
    collectLosses && configuration !== null && ranges.length === excluded.size && !customAssertions;
  const dependencySnapshot = (root: Node, excludedNodes?: ReadonlySet<Node>): unknown[] | null => {
    const dependencies: unknown[] = [];
    let valid = true;
    const visit = (node: Node) => {
      if (excludedNodes?.has(node)) return;
      let request: Node | undefined;
      let mode: "import" | "require" = "require";
      if (node.type === "ImportExpression") {
        request = node.source;
        mode = "import";
      } else if (node.type === "TSExternalModuleReference") request = node.expression;
      else if (
        node.type === "CallExpression" &&
        ((node.callee.type === "Identifier" && node.callee.name === "require") ||
          node.callee.type === "Import" ||
          (node.callee.type === "MemberExpression" &&
            node.callee.object.type === "Identifier" &&
            node.callee.object.name === "module" &&
            ((node.callee.property.type === "Identifier" &&
              node.callee.property.name === "require") ||
              (node.callee.property.type === "StringLiteral" &&
                node.callee.property.value === "require"))))
      ) {
        request = node.arguments[0];
        if (node.callee.type === "Import") mode = "import";
      }
      if (request) {
        if (request.type !== "StringLiteral") valid = false;
        else {
          const dependency = readProofModule(request.value, mode, true);
          if (dependency === "external") dependencies.push([request.value, mode, "external"]);
          else if (!dependency) valid = false;
          else {
            const parsed = parseProof(dependency.source, dependency.path);
            const config = readProofConfig(dependency.path);
            if (
              "error" in parsed ||
              config === null ||
              hasCustomAssertions(parsed.program) ||
              (hasModuleDependency(parsed.program) && !inertAssertionModule(parsed.program))
            )
              valid = false;
            else
              dependencies.push([request.value, mode, dependency.path, dependency.source, config]);
          }
        }
      }
      for (const child of children(node)) visit(child);
    };
    visit(root);
    return valid ? dependencies : null;
  };
  const sharedDependencies = lossComplete ? dependencySnapshot(program, testBodies) : null;
  if (sharedDependencies === null) lossComplete = false;
  if (program.type === "Program") {
    for (const statement of program.body) {
      const source =
        statement.type === "ImportDeclaration" || statement.type === "ExportAllDeclaration"
          ? statement.source
          : statement.type === "ExportNamedDeclaration"
            ? statement.source
            : null;
      if (!source) continue;
      const module = readProofModule(source.value, "import");
      const runnerBinding =
        statement.type === "ImportDeclaration" &&
        statement.specifiers.some(
          (specifier) =>
            specifier.type === "ImportNamespaceSpecifier" ||
            (specifier.type === "ImportSpecifier" &&
              ["test", "it", "describe", "suite", "expect", "onTestFinished"].includes(
                specifier.imported.type === "Identifier"
                  ? specifier.imported.name
                  : specifier.imported.value,
              )),
        );
      if (
        lossComplete &&
        source.value === "vitest" &&
        runnerBinding &&
        !readProofModule(source.value, "import", true)
      )
        lossComplete = false;
      if (module === "external") continue;
      if (!module) {
        complete = false;
        lossComplete = false;
        continue;
      }
      const parsedModule = parseProof(module.source, module.path);
      if ("error" in parsedModule || hasCustomAssertions(parsedModule.program)) {
        complete = false;
        lossComplete = false;
        continue;
      }
      const moduleConfiguration = readProofConfig(module.path);
      if (moduleConfiguration === null) {
        complete = false;
        lossComplete = false;
        continue;
      }
      const item = [module.path, module.source, moduleConfiguration];
      if (hasModuleDependency(parsedModule.program)) {
        complete = false;
        if (lossComplete && inertAssertionModule(parsedModule.program)) lossModules.push(item);
        else lossComplete = false;
      } else {
        modules.push(item);
        lossModules.push(item);
      }
    }
  }
  const context = complete
    ? JSON.stringify([
        outerTokens.map((token) => token.text),
        proofShape(program, excluded),
        configuration,
        modules,
      ])
    : null;
  const bodies = new Map<Node, unknown[]>();
  if (lossComplete) {
    for (const test of suite.tests) {
      const body = test.counts?.proofBody;
      if (!body || bodies.has(body)) continue;
      const dependencies = dependencySnapshot(body);
      if (dependencies === null) lossComplete = false;
      else bodies.set(body, dependencies);
    }
  }
  const lossContext = lossComplete
    ? JSON.stringify([
        outerTokens.map((token) => token.text),
        proofShape(program, excluded),
        configuration,
        lossModules,
        sharedDependencies,
        [...bodies.values()],
      ])
    : null;
  for (const test of suite.tests) {
    if (test.counts) {
      test.counts.proofContext = context;
      test.counts.lossContext = lossContext;
    }
  }
  return { suite, program, testBodies, suiteCallbacks: executedSuiteCallbacks, functions };
}

export function scanCensusFacts(
  source: string,
  file: string,
  cwd: string,
  readModule: (specifier: string) => { path: string; source: string } | null,
): CensusFacts | null {
  let scanned: Scan;
  try {
    scanned = scan(
      source,
      file,
      readModule,
      () => null,
      () => null,
    );
  } catch {
    return null;
  }
  if ("error" in scanned) return null;
  const { suite, program, testBodies, suiteCallbacks, functions: scannedFunctions } = scanned;
  type Local = { request: string; member: string | null };
  type Bindings = {
    assertions: Set<string>;
    installers: Set<string>;
    chai: Set<string>;
    fs: Set<string>;
    writers: Map<string, string>;
    locals: Map<string, Local>;
  };
  const unsupportedModule = (name: string) =>
    /^(?:(?:node:)?assert(?:\/strict)?|chai(?:\/.*)?|should(?:\/.*)?|power-assert(?:\/.*)?|@power-assert\/.*)$/.test(
      name,
    );
  const writeMethods = new Set([
    "writeFile",
    "writeFileSync",
    "appendFile",
    "appendFileSync",
    "truncate",
    "truncateSync",
    "unlink",
    "unlinkSync",
    "rm",
    "rmSync",
    "rename",
    "renameSync",
    "copyFile",
    "copyFileSync",
    "link",
    "linkSync",
    "symlink",
    "symlinkSync",
    "open",
    "openSync",
    "createWriteStream",
    "write",
    "writeSync",
    "writev",
    "writevSync",
    "ftruncate",
    "ftruncateSync",
  ]);
  const request = (node: Node | null | undefined): string | null => {
    if (node?.type === "AwaitExpression") return request(node.argument);
    const argument =
      node?.type === "ImportExpression"
        ? node.source
        : node?.type === "CallExpression" &&
            node.callee.type === "Identifier" &&
            node.callee.name === "require" &&
            node.arguments.length === 1
          ? node.arguments[0]
          : undefined;
    return argument?.type === "StringLiteral" ? argument.value : null;
  };
  const emptyBindings = (): Bindings => ({
    assertions: new Set(),
    installers: new Set(),
    chai: new Set(),
    fs: new Set(),
    writers: new Map(),
    locals: new Map(),
  });
  const add = (bindings: Bindings, name: string, module: string, member: string | null) => {
    if (
      (module === "chai" || module === "vitest") &&
      (member === "should" || member === "Should")
    ) {
      bindings.installers.add(name);
      return;
    }
    if ((module === "chai" && member === null) || (module === "vitest" && member === "chai"))
      bindings.chai.add(name);
    if (
      unsupportedModule(module) ||
      (module === "vitest" && ["assert", "chai"].includes(member ?? ""))
    )
      bindings.assertions.add(name);
    else if (
      module === "fs" ||
      module === "node:fs" ||
      module === "fs/promises" ||
      module === "node:fs/promises"
    ) {
      if (member && writeMethods.has(member)) bindings.writers.set(name, member);
      else if (member === null || member === "promises") bindings.fs.add(name);
    } else if (module.startsWith("./") || module.startsWith("../")) {
      bindings.locals.set(name, { request: module, member });
    }
  };
  const global = emptyBindings();
  const requests = new Set<string>();
  const collect = (node: Node, bindings: Bindings, skipTests: boolean, parent?: Node) => {
    if (skipTests && testBodies.has(node)) return;
    if (
      skipTests &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression") &&
      !suiteCallbacks.has(node)
    )
      return;
    if (node.type === "ImportDeclaration") {
      if (
        bindings === global &&
        (node.source.value.startsWith("./") || node.source.value.startsWith("../"))
      )
        requests.add(node.source.value);
      for (const specifier of node.specifiers) {
        const member =
          specifier.type === "ImportSpecifier"
            ? specifier.imported.type === "Identifier"
              ? specifier.imported.name
              : specifier.imported.value
            : specifier.type === "ImportDefaultSpecifier"
              ? "default"
              : null;
        add(
          bindings,
          specifier.local.name,
          node.source.value,
          member === "default" ? null : member,
        );
      }
    } else if (node.type === "VariableDeclarator") {
      const module = request(node.init);
      if (bindings === global && (module?.startsWith("./") || module?.startsWith("../")))
        requests.add(module);
      if (module && node.id.type === "Identifier") add(bindings, node.id.name, module, null);
      else if (module && node.id.type === "ObjectPattern") {
        for (const property of node.id.properties) {
          if (
            property.type === "ObjectProperty" &&
            !property.computed &&
            property.value.type === "Identifier" &&
            (property.key.type === "Identifier" || property.key.type === "StringLiteral")
          ) {
            add(
              bindings,
              property.value.name,
              module,
              property.key.type === "Identifier" ? property.key.name : property.key.value,
            );
          }
        }
      } else if (node.id.type === "Identifier" && node.init) {
        const access =
          node.init.type === "MemberExpression" || node.init.type === "OptionalMemberExpression"
            ? node.init
            : null;
        const direct = access && request(access.object);
        const path = memberPath(node.init);
        const root = path?.[0];
        if (access && direct && unsupportedModule(direct)) {
          const property = access.property;
          add(
            bindings,
            node.id.name,
            direct,
            property.type === "Identifier" && !access.computed
              ? property.name
              : property.type === "StringLiteral"
                ? property.value
                : null,
          );
        } else if (root && parent?.type === "VariableDeclaration") {
          if (
            (path.length === 1 && bindings.installers.has(root)) ||
            (path.length === 2 &&
              bindings.chai.has(root) &&
              ["should", "Should"].includes(path[1] ?? ""))
          )
            bindings.installers.add(node.id.name);
          else if (bindings.locals.has(root)) {
            const local = bindings.locals.get(root) as Local;
            if (path.length === 1 || (path.length === 2 && local.member === null))
              bindings.locals.set(node.id.name, {
                request: local.request,
                member: local.member ?? path[1] ?? null,
              });
          } else if (bindings.assertions.has(root)) {
            bindings.assertions.add(node.id.name);
            if (path.length === 1 && bindings.chai.has(root)) bindings.chai.add(node.id.name);
          }
        }
      }
    }
    for (const child of children(node)) collect(child, bindings, skipTests, node);
  };
  collect(program, global, true);
  const localNames = (fn: Fn): string[] => {
    const shadowed = fn.params.flatMap(parameterNames);
    if (fn.body.type === "BlockStatement")
      for (const statement of fn.body.body) {
        if (statement.type === "VariableDeclaration")
          for (const declaration of statement.declarations)
            shadowed.push(...parameterNames(declaration.id));
        if (statement.type === "FunctionDeclaration" && statement.id)
          shadowed.push(statement.id.name);
      }
    return shadowed;
  };
  const scopedBindings = (fn: Fn, outer: Bindings): Bindings => {
    const bindings: Bindings = {
      assertions: new Set(outer.assertions),
      installers: new Set(outer.installers),
      chai: new Set(outer.chai),
      fs: new Set(outer.fs),
      writers: new Map(outer.writers),
      locals: new Map(outer.locals),
    };
    for (const name of localNames(fn)) {
      bindings.assertions.delete(name);
      bindings.installers.delete(name);
      bindings.chai.delete(name);
      bindings.fs.delete(name);
      bindings.writers.delete(name);
      bindings.locals.delete(name);
    }
    if (fn.body.type === "BlockStatement")
      for (const statement of fn.body.body)
        if (statement.type === "VariableDeclaration") collect(statement, bindings, true);
    return bindings;
  };
  const installsShould = (node: Node, bindings: Bindings, collection = false): boolean => {
    if (collection && testBodies.has(node)) return false;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      if (!collection || !suiteCallbacks.has(node)) return false;
      bindings = scopedBindings(node, bindings);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      return (
        installsShould(node.test, bindings, collection) ||
        (condition !== false && installsShould(node.consequent, bindings, collection)) ||
        (condition !== true &&
          node.alternate !== null &&
          node.alternate !== undefined &&
          installsShould(node.alternate, bindings, collection))
      );
    }
    if (
      node.type === "ImportDeclaration" &&
      /^chai\/register-should(?:\.js)?$/.test(node.source.value)
    )
      return true;
    if (node.type === "CallExpression") {
      const path = memberPath(node.callee);
      const root = path?.[0];
      if (
        root &&
        ((path?.length === 1 && bindings.installers.has(root)) ||
          (path?.length === 2 &&
            bindings.chai.has(root) &&
            ["should", "Should"].includes(path[1] ?? "")))
      )
        return true;
    }
    return [...children(node)].some((child) => installsShould(child, bindings, collection));
  };
  let globalShould = installsShould(program, global, true);
  const helperCache = new Map<string, { program: Node; path: string; bindings: Bindings } | null>();
  const helper = (name: string) => {
    if (helperCache.has(name)) return helperCache.get(name) ?? null;
    let module: { path: string; source: string } | null;
    try {
      module = readModule(name);
    } catch {
      module = null;
    }
    if (!module) {
      helperCache.set(name, null);
      return null;
    }
    const parsed = parseProof(module.source, module.path);
    if ("error" in parsed) {
      helperCache.set(name, null);
      return null;
    }
    const bindings = emptyBindings();
    collect(parsed.program, bindings, false);
    const result = { program: parsed.program, path: module.path, bindings };
    helperCache.set(name, result);
    return result;
  };
  const helperExport = (body: Node, member: string | null): Node | null => {
    if (body.type !== "Program") return null;
    const wanted = member ?? "default";
    for (const statement of body.body) {
      if (statement.type === "ExportDefaultDeclaration" && wanted === "default")
        return statement.declaration;
      const declaration =
        statement.type === "ExportNamedDeclaration" ? statement.declaration : null;
      if (declaration?.type === "FunctionDeclaration" && declaration.id?.name === wanted)
        return declaration;
      if (declaration?.type === "VariableDeclaration") {
        const value = declaration.declarations.find(
          (item) => item.id.type === "Identifier" && item.id.name === wanted,
        );
        if (value?.init) return value.init;
      }
      if (
        statement.type === "ExpressionStatement" &&
        statement.expression.type === "AssignmentExpression" &&
        memberPath(statement.expression.left)?.join(".") === `exports.${wanted}`
      )
        return statement.expression.right;
    }
    return null;
  };
  const literalRequest = (node: Node | null | undefined): string | null => {
    const module = request(node);
    if (module) return module;
    if (node?.type === "AwaitExpression") return literalRequest(node.argument);
    const argument =
      node?.type === "ImportExpression"
        ? node.source
        : node?.type === "CallExpression" &&
            node.callee.type === "Identifier" &&
            node.callee.name === "require" &&
            node.arguments.length === 1
          ? node.arguments[0]
          : null;
    return argument?.type === "TemplateLiteral" && argument.expressions.length === 0
      ? (argument.quasis[0]?.value.cooked ?? null)
      : null;
  };
  const vitestNamespaces = (node: Node, names = new Set<string>()): Set<string> => {
    if (node.type === "ImportDeclaration" && node.source.value === "vitest")
      for (const specifier of node.specifiers)
        if (
          specifier.type === "ImportNamespaceSpecifier" ||
          specifier.type === "ImportDefaultSpecifier"
        )
          names.add(specifier.local.name);
    if (
      node.type === "VariableDeclarator" &&
      node.id.type === "Identifier" &&
      literalRequest(node.init) === "vitest"
    )
      names.add(node.id.name);
    for (const child of children(node)) vitestNamespaces(child, names);
    return names;
  };
  const referencesUnsupported = (
    node: Node,
    namespaces: ReadonlySet<string>,
    localRequests?: Set<string>,
  ): boolean => {
    const module =
      node.type === "ImportDeclaration" ||
      node.type === "ExportNamedDeclaration" ||
      node.type === "ExportAllDeclaration"
        ? node.source?.value
        : literalRequest(node);
    if (module && unsupportedModule(module)) return true;
    if (
      node.type === "ImportDeclaration" &&
      module === "vitest" &&
      node.specifiers.some(
        (specifier) =>
          specifier.type === "ImportSpecifier" &&
          (specifier.imported.type === "Identifier" ||
            specifier.imported.type === "StringLiteral") &&
          ["assert", "chai"].includes(
            specifier.imported.type === "Identifier"
              ? specifier.imported.name
              : specifier.imported.value,
          ),
      )
    )
      return true;
    if (
      node.type === "VariableDeclarator" &&
      node.id.type === "ObjectPattern" &&
      (literalRequest(node.init) === "vitest" ||
        (node.init?.type === "Identifier" && namespaces.has(node.init.name))) &&
      node.id.properties.some(
        (property) =>
          property.type === "ObjectProperty" &&
          (property.key.type === "Identifier" || property.key.type === "StringLiteral") &&
          ["assert", "chai"].includes(
            property.key.type === "Identifier" ? property.key.name : property.key.value,
          ),
      )
    )
      return true;
    if (
      (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") &&
      (literalRequest(node.object) === "vitest" ||
        (node.object.type === "Identifier" && namespaces.has(node.object.name))) &&
      (node.property.type === "Identifier" || node.property.type === "StringLiteral") &&
      ["assert", "chai"].includes(
        node.property.type === "Identifier" ? node.property.name : node.property.value,
      )
    )
      return true;
    if (module && (module.startsWith("./") || module.startsWith("../"))) localRequests?.add(module);
    return [...children(node)].some((child) =>
      referencesUnsupported(child, namespaces, localRequests),
    );
  };
  const referencedModules = new Set<string>();
  const fileReferencesUnsupported =
    referencesUnsupported(program, vitestNamespaces(program), referencedModules) ||
    [...referencedModules].some((name) => {
      const module = helper(name);
      return module
        ? referencesUnsupported(module.program, vitestNamespaces(module.program))
        : false;
    });
  for (const local of requests) {
    const module = helper(local);
    if (!module || installsShould(module.program, module.bindings, true)) globalShould = true;
  }
  const callsShouldInstaller = (node: Node, bindings: Bindings, skipTests: boolean): boolean => {
    if (skipTests && testBodies.has(node)) return false;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      if (!suiteCallbacks.has(node)) return false;
      bindings = scopedBindings(node, bindings);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      return (
        callsShouldInstaller(node.test, bindings, skipTests) ||
        (condition !== false && callsShouldInstaller(node.consequent, bindings, skipTests)) ||
        (condition !== true &&
          node.alternate !== null &&
          node.alternate !== undefined &&
          callsShouldInstaller(node.alternate, bindings, skipTests))
      );
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const path = memberPath(node.callee);
      const binding = path?.[0] && bindings.locals.get(path[0]);
      if (binding) {
        const module = helper(binding.request);
        const target = module && helperExport(module.program, binding.member ?? path?.[1] ?? null);
        if (!module || !target) return true;
        if (
          (target.type === "FunctionDeclaration" ||
            target.type === "FunctionExpression" ||
            target.type === "ArrowFunctionExpression") &&
          installsShould(target.body, module.bindings, true)
        )
          return true;
      }
    }
    return [...children(node)].some((child) => callsShouldInstaller(child, bindings, skipTests));
  };
  globalShould ||= callsShouldInstaller(program, global, true);
  const activeSuites = new WeakSet<Node>();
  const runnable = suite.tests.filter((test) => !isDefinitelySkipped(test));
  for (const test of runnable)
    for (const block of test.chain) if (block.suiteCallback) activeSuites.add(block.suiteCallback);
  const hookKinds = new Set(["beforeAll", "beforeEach", "aroundEach", "afterAll", "afterEach"]);
  const hookNames = new Map([...hookKinds].map((name) => [name, name]));
  const eachHookNames = new Set(["beforeEach", "aroundEach", "afterEach"]);
  const afterAllNames = new Set(["afterAll"]);
  const hookNamespaces = new Set(["globalThis", "global"]);
  const addHookAlias = (name: string, alias: string, names: Map<string, string>) => {
    if (hookKinds.has(name)) names.set(alias, name);
  };
  const addHookDeclaration = (
    declaration: VariableDeclarator,
    names: Map<string, string>,
    namespaces: Set<string>,
  ) => {
    const module = request(declaration.init);
    if (!module || !RUNNERS.has(module)) return;
    if (declaration.id.type === "Identifier") namespaces.add(declaration.id.name);
    if (declaration.id.type === "ObjectPattern")
      for (const property of declaration.id.properties)
        if (
          property.type === "ObjectProperty" &&
          property.key.type === "Identifier" &&
          property.value.type === "Identifier"
        )
          addHookAlias(property.key.name, property.value.name, names);
  };
  const removeHookShadows = (
    statements: readonly Node[],
    names: Map<string, string>,
    namespaces: Set<string>,
  ) => {
    for (const statement of statements) {
      const declaration =
        statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
      const shadowed =
        declaration?.type === "VariableDeclaration"
          ? declaration.declarations.flatMap((item) => parameterNames(item.id))
          : (declaration?.type === "FunctionDeclaration" ||
                declaration?.type === "ClassDeclaration") &&
              declaration.id
            ? [declaration.id.name]
            : statement.type === "ImportDeclaration"
              ? statement.specifiers.map((specifier) => specifier.local.name)
              : [];
      for (const name of shadowed) {
        names.delete(name);
        namespaces.delete(name);
      }
    }
  };
  const hoistedHookDeclarations = (root: Node): VariableDeclarator[] => {
    const declarations: VariableDeclarator[] = [];
    const visit = (node: Node) => {
      if (
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression" ||
        node.type === "ObjectMethod" ||
        node.type === "ClassMethod" ||
        node.type === "ClassPrivateMethod"
      )
        return;
      if (node.type === "VariableDeclaration" && node.kind === "var")
        declarations.push(...node.declarations);
      for (const child of children(node)) visit(child);
    };
    visit(root);
    return declarations;
  };
  if (program.type === "Program") {
    removeHookShadows(program.body, hookNames, hookNamespaces);
    const hoisted = hoistedHookDeclarations(program);
    for (const declaration of hoisted)
      for (const name of parameterNames(declaration.id)) {
        hookNames.delete(name);
        hookNamespaces.delete(name);
      }
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration" && RUNNERS.has(statement.source.value)) {
        for (const specifier of statement.specifiers) {
          if (specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier")
            addHookAlias(specifier.imported.name, specifier.local.name, hookNames);
          if (
            specifier.type === "ImportNamespaceSpecifier" ||
            specifier.type === "ImportDefaultSpecifier"
          )
            hookNamespaces.add(specifier.local.name);
        }
      }
      if (statement.type === "VariableDeclaration")
        for (const declaration of statement.declarations)
          addHookDeclaration(declaration, hookNames, hookNamespaces);
    }
    for (const declaration of hoisted) addHookDeclaration(declaration, hookNames, hookNamespaces);
  }
  type HookScope = { names: Map<string, string>; namespaces: Set<string> };
  const hookExpression = (node: Node): Node => {
    while (
      node.type === "TSAsExpression" ||
      node.type === "TSTypeAssertion" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSNonNullExpression" ||
      node.type === "TSInstantiationExpression" ||
      node.type === "ParenthesizedExpression"
    )
      node = node.expression;
    return node;
  };
  const hookNamespace = (node: Node, hooks: HookScope): boolean => {
    const object = hookExpression(node);
    return (
      (object.type === "Identifier" && hooks.namespaces.has(object.name)) ||
      RUNNERS.has(request(object) ?? "")
    );
  };
  const hookName = (node: Node, hooks: HookScope): string | null => {
    node = hookExpression(node);
    if (node.type === "Identifier") return hooks.names.get(node.name) ?? null;
    if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
      if (
        hookNamespace(node.object, hooks) &&
        ((!node.computed && node.property.type === "Identifier") ||
          (node.computed && node.property.type === "StringLiteral"))
      ) {
        const name = node.property.type === "Identifier" ? node.property.name : node.property.value;
        if (hookKinds.has(name)) return name;
      }
    }
    return null;
  };
  const scopedHooks = (fn: Fn, outer: HookScope): HookScope => {
    const shadowed = new Set(localNames(fn));
    if (fn.type !== "ArrowFunctionExpression" && fn.id) shadowed.add(fn.id.name);
    const hoisted = hoistedHookDeclarations(fn.body);
    for (const declaration of hoisted)
      for (const name of parameterNames(declaration.id)) shadowed.add(name);
    const names = new Map([...outer.names].filter(([name]) => !shadowed.has(name)));
    const namespaces = new Set([...outer.namespaces].filter((name) => !shadowed.has(name)));
    if (fn.body.type === "BlockStatement")
      for (const statement of fn.body.body)
        if (statement.type === "VariableDeclaration")
          for (const declaration of statement.declarations)
            addHookDeclaration(declaration, names, namespaces);
    for (const declaration of hoisted) addHookDeclaration(declaration, names, namespaces);
    return { names, namespaces };
  };
  const hookShould = (node: Node, bindings: Bindings, hooks: HookScope): boolean => {
    if (testBodies.has(node)) return false;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      if (!activeSuites.has(node)) return false;
      bindings = scopedBindings(node, bindings);
      hooks = scopedHooks(node, hooks);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      return (
        hookShould(node.test, bindings, hooks) ||
        (condition !== false && hookShould(node.consequent, bindings, hooks)) ||
        (condition !== true &&
          node.alternate !== null &&
          node.alternate !== undefined &&
          hookShould(node.alternate, bindings, hooks))
      );
    }
    if (
      (node.type === "CallExpression" || node.type === "OptionalCallExpression") &&
      hookName(node.callee, hooks)
    ) {
      const callback = node.arguments[0];
      if (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression") {
        const hookBindings = scopedBindings(callback, bindings);
        if (
          installsShould(callback.body, hookBindings) ||
          callsShouldInstaller(callback.body, hookBindings, false)
        )
          return true;
      }
    }
    return [...children(node)].some((child) => hookShould(child, bindings, hooks));
  };
  if (runnable.length > 0)
    globalShould ||= hookShould(program, global, { names: hookNames, namespaces: hookNamespaces });
  function unsupportedHelper(request: string, member: string | null, shouldActive: boolean) {
    const module = helper(request);
    const target = module && helperExport(module.program, member);
    if (!module || !target) return true;
    return hasUnsupported(
      target,
      module.bindings,
      false,
      shouldActive || installsShould(target, module.bindings),
      new Set(),
      new Map(),
    );
  }
  const hasUnsupported = (
    node: Node,
    bindings: Bindings,
    followLocal: boolean,
    shouldActive: boolean,
    contexts: ReadonlySet<string> = new Set(),
    localFunctions: ReadonlyMap<string, Fn | null> = scannedFunctions,
    parent?: Node,
  ): boolean => {
    if (node.type === "Identifier") {
      const property =
        parent?.type === "MemberExpression" && parent.property === node && !parent.computed;
      const key =
        parent?.type === "ObjectProperty" &&
        parent.key === node &&
        !parent.computed &&
        !parent.shorthand;
      const declaration = parent?.type === "VariableDeclarator" && parent.id === node;
      const installer =
        bindings.chai.has(node.name) &&
        parent?.type === "MemberExpression" &&
        parent.object === node &&
        !parent.computed &&
        parent.property.type === "Identifier" &&
        ["should", "Should"].includes(parent.property.name);
      if (!property && !key && !declaration && !installer && bindings.assertions.has(node.name))
        return true;
      if (
        !property &&
        !key &&
        !declaration &&
        localFunctions.has(node.name) &&
        !(parent?.type === "CallExpression" && parent.callee === node)
      ) {
        const fn = localFunctions.get(node.name);
        if (
          !followLocal ||
          !fn ||
          hasUnsupported(fn.body, bindings, false, shouldActive, contexts, localFunctions)
        )
          return true;
      }
      if (
        bindings.installers.has(node.name) &&
        parent?.type === "CallExpression" &&
        parent.callee !== node
      )
        return true;
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const path = memberPath(node.callee);
      const root = path?.[0];
      if (
        root &&
        contexts.has(root) &&
        (path?.[1] === "assert" || CONTEXT_ASSERTIONS.has(path?.[1] ?? ""))
      )
        return true;
      if (
        root &&
        bindings.assertions.has(root) &&
        !(bindings.chai.has(root) && ["should", "Should"].includes(path?.at(-1) ?? ""))
      )
        return true;
      if (root && bindings.locals.has(root)) {
        if (!followLocal) return true;
        const binding = bindings.locals.get(root) as Local;
        if (unsupportedHelper(binding.request, binding.member ?? path?.[1] ?? null, shouldActive))
          return true;
      }
      if (node.callee.type === "MemberExpression") {
        let first = node.callee;
        while (first.object.type === "MemberExpression") first = first.object;
        const local = request(first.object);
        if (local?.startsWith("./") || local?.startsWith("../")) {
          if (!followLocal) return true;
          const member =
            !first.computed && first.property.type === "Identifier" ? first.property.name : null;
          if (!member || unsupportedHelper(local, member, shouldActive)) return true;
        }
      }
      if (root && localFunctions.has(root)) {
        const fn = localFunctions.get(root);
        if (
          !followLocal ||
          !fn ||
          hasUnsupported(fn.body, bindings, false, shouldActive, contexts, localFunctions)
        )
          return true;
      }
      if (
        node.callee.type === "MemberExpression" &&
        request(node.callee.object) &&
        unsupportedModule(request(node.callee.object) as string)
      )
        return true;
    }
    if (
      shouldActive &&
      node.type === "MemberExpression" &&
      ((!node.computed && node.property.type === "Identifier" && node.property.name === "should") ||
        (node.computed &&
          node.property.type === "StringLiteral" &&
          node.property.value === "should"))
    )
      return true;
    const module = request(node);
    if (module && unsupportedModule(module)) return true;
    if (!followLocal && module && (module.startsWith("./") || module.startsWith("../")))
      return true;
    if (
      (node.type === "ImportExpression" ||
        (node.type === "CallExpression" &&
          node.callee.type === "Identifier" &&
          node.callee.name === "require")) &&
      !module
    )
      return true;
    return [...children(node)].some((child) =>
      hasUnsupported(child, bindings, followLocal, shouldActive, contexts, localFunctions, node),
    );
  };
  const identities = (test: TestCase): string | null => {
    if (
      test.virtual ||
      test.parameterized ||
      test.conditional ||
      test.chain.some(
        (block) =>
          block.each !== null ||
          block.indirect ||
          block.conditional ||
          block.callbackUnknown ||
          block.pairingUnknown ||
          block.rowIdentityUnknown ||
          block.proofTitle === null,
      )
    )
      return null;
    return JSON.stringify(test.chain.map((block) => block.proofTitle));
  };
  const occurrence = new Map<string, number>();
  for (const test of suite.tests) {
    const identity = identities(test);
    if (identity !== null) occurrence.set(identity, (occurrence.get(identity) ?? 0) + 1);
  }
  const facts = new Map<string, CensusFacts["tests"][number]>();
  let unknownRegistrations = suite.unknownRegistrations;
  const prepared = suite.tests.map((test) => {
    const block = test.chain.at(-1);
    const parameterized =
      Boolean(test.parameterized) || test.chain.some((item) => item.each !== null);
    const candidate = identities(test);
    const identity = candidate !== null && occurrence.get(candidate) === 1 ? candidate : null;
    let bindings = global;
    for (const suiteBlock of test.chain)
      if (suiteBlock.suiteCallback) bindings = scopedBindings(suiteBlock.suiteCallback, bindings);
    if (bindings === global) {
      bindings = {
        assertions: new Set(global.assertions),
        installers: new Set(global.installers),
        chai: new Set(global.chai),
        fs: new Set(global.fs),
        writers: new Map(global.writers),
        locals: new Map(global.locals),
      };
    }
    if (test.counts?.proofBody) collect(test.counts.proofBody, bindings, false);
    const shadowed = new Set(test.callback?.params.flatMap(parameterNames) ?? []);
    const testFunctions = new Map(scannedFunctions);
    if (test.counts?.proofBody?.type === "BlockStatement") {
      for (const statement of test.counts.proofBody.body) {
        if (statement.type === "VariableDeclaration") {
          for (const declaration of statement.declarations) {
            if (!request(declaration.init)) {
              for (const name of parameterNames(declaration.id)) {
                shadowed.add(name);
                if (
                  declaration.id.type === "Identifier" &&
                  (declaration.init?.type === "ArrowFunctionExpression" ||
                    declaration.init?.type === "FunctionExpression")
                )
                  testFunctions.set(name, declaration.init);
                else testFunctions.delete(name);
              }
            }
          }
        } else if (statement.type === "FunctionDeclaration" && statement.id) {
          shadowed.add(statement.id.name);
          testFunctions.set(statement.id.name, statement);
        }
      }
    }
    for (const name of shadowed) {
      bindings.assertions.delete(name);
      bindings.installers.delete(name);
      bindings.chai.delete(name);
      bindings.fs.delete(name);
      bindings.writers.delete(name);
      bindings.locals.delete(name);
      if (test.callback?.params.some((param) => parameterNames(param).includes(name)))
        testFunctions.delete(name);
    }
    if (test.counts?.proofBody) collect(test.counts.proofBody, bindings, false);
    const contexts = new Set<string>();
    const parameter =
      test.callback?.params[test.parameterized?.block.each?.label.endsWith(".for") ? 1 : 0];
    if (parameter?.type === "Identifier") contexts.add(parameter.name);
    if (parameter?.type === "ObjectPattern") {
      for (const property of parameter.properties) {
        if (
          property.type === "ObjectProperty" &&
          !property.computed &&
          property.key.type === "Identifier" &&
          property.key.name === "assert" &&
          property.value.type === "Identifier"
        )
          bindings.assertions.add(property.value.name);
      }
    }
    const uncertain =
      test.conditional ||
      test.chain.some(
        (item) =>
          item.indirect ||
          item.conditional ||
          item.callbackUnknown ||
          item.pairingUnknown ||
          item.rowIdentityUnknown,
      );
    const body = test.counts?.proofBody;
    const localShould = Boolean(
      body && (installsShould(body, bindings) || callsShouldInstaller(body, bindings, false)),
    );
    return {
      test,
      block,
      parameterized,
      identity,
      bindings,
      contexts,
      testFunctions,
      uncertain,
      localShould,
    };
  });
  const possibleShould =
    globalShould ||
    prepared.some(({ test, localShould }) => !isDefinitelySkipped(test) && localShould);
  for (const {
    test,
    block,
    parameterized,
    identity,
    bindings,
    contexts,
    testFunctions,
    uncertain,
    localShould,
  } of prepared) {
    const unsupported =
      !test.counts?.proofBody ||
      Boolean(uncertain) ||
      (!parameterized && identity === null) ||
      hasUnsupported(
        test.counts.proofBody,
        bindings,
        true,
        possibleShould || localShould,
        contexts,
        testFunctions,
      );
    if (identity === null && !parameterized) unknownRegistrations = true;
    const key = block?.registrationKey ?? `${test.line}:${test.id}`;
    const old = facts.get(key);
    facts.set(key, {
      identity: parameterized ? null : identity,
      registration: block?.registration ?? null,
      unsupported: unsupported || Boolean(old?.unsupported),
    });
  }
  const unsupportedHookScopes = new Set<Node>();
  let afterAllUnsupported = false;
  let otherUnsupportedHook = false;
  const makesCall = (node: Node): boolean =>
    node.type === "CallExpression" ||
    node.type === "OptionalCallExpression" ||
    node.type === "NewExpression" ||
    node.type === "ImportExpression" ||
    node.type === "TaggedTemplateExpression" ||
    [...children(node)].some(makesCall);
  const inspectHooks = (
    node: Node,
    scope: Node,
    bindings: Bindings,
    hooks: HookScope,
    directCalls: boolean,
    parent?: Node,
    grandparent?: Node,
  ): void => {
    if (testBodies.has(node)) return;
    if (node.type.startsWith("TSType") && node.type !== "TSTypeAssertion") return;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      if (testBodies.has(node.body) || (suiteCallbacks.has(node) && !activeSuites.has(node)))
        return;
      if (activeSuites.has(node)) {
        scope = node;
        directCalls = true;
      } else {
        directCalls = false;
      }
      bindings = scopedBindings(node, bindings);
      hooks = scopedHooks(node, hooks);
    }
    if (
      node.type === "ObjectMethod" ||
      node.type === "ClassMethod" ||
      node.type === "ClassPrivateMethod"
    ) {
      directCalls = false;
      hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
      for (const parameter of node.params)
        for (const name of parameterNames(parameter)) {
          hooks.names.delete(name);
          hooks.namespaces.delete(name);
        }
      const hoisted = hoistedHookDeclarations(node.body);
      for (const declaration of hoisted)
        for (const name of parameterNames(declaration.id)) {
          hooks.names.delete(name);
          hooks.namespaces.delete(name);
        }
      for (const declaration of hoisted)
        addHookDeclaration(declaration, hooks.names, hooks.namespaces);
    }
    if (node.type === "CatchClause" && node.param) {
      hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
      for (const name of parameterNames(node.param)) {
        hooks.names.delete(name);
        hooks.namespaces.delete(name);
      }
    }
    if (
      node.type === "ForStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement"
    ) {
      const declaration = node.type === "ForStatement" ? node.init : node.left;
      if (declaration?.type === "VariableDeclaration") {
        hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
        removeHookShadows([declaration], hooks.names, hooks.namespaces);
        for (const item of declaration.declarations)
          addHookDeclaration(item, hooks.names, hooks.namespaces);
      }
    }
    if (node.type === "BlockStatement") {
      hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
      removeHookShadows(node.body, hooks.names, hooks.namespaces);
      for (const statement of node.body)
        if (statement.type === "VariableDeclaration")
          for (const declaration of statement.declarations)
            addHookDeclaration(declaration, hooks.names, hooks.namespaces);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      inspectHooks(node.test, scope, bindings, hooks, directCalls, node, parent);
      if (condition !== false)
        inspectHooks(node.consequent, scope, bindings, hooks, directCalls, node, parent);
      if (condition !== true && node.alternate)
        inspectHooks(node.alternate, scope, bindings, hooks, directCalls, node, parent);
      return;
    }
    if (
      fileReferencesUnsupported &&
      ((node.type === "ExportAllDeclaration" &&
        node.exportKind !== "type" &&
        RUNNERS.has(node.source.value)) ||
        (node.type === "ExportNamedDeclaration" &&
          node.exportKind !== "type" &&
          node.source &&
          RUNNERS.has(node.source.value) &&
          node.specifiers.some(
            (specifier) =>
              specifier.type === "ExportNamespaceSpecifier" ||
              (specifier.type === "ExportSpecifier" &&
                specifier.exportKind !== "type" &&
                eachHookNames.has(
                  specifier.local.type === "Identifier"
                    ? specifier.local.name
                    : specifier.local.value,
                )),
          )))
    ) {
      otherUnsupportedHook = true;
      unsupportedHookScopes.add(scope);
    }
    if (
      fileReferencesUnsupported &&
      node.type === "VariableDeclarator" &&
      node.id.type === "ObjectPattern" &&
      node.init?.type === "Identifier" &&
      hooks.namespaces.has(node.init.name) &&
      node.id.properties.some(
        (property) =>
          property.type === "ObjectProperty" &&
          ((!property.computed && property.key.type === "Identifier") ||
            property.key.type === "StringLiteral") &&
          eachHookNames.has(
            property.key.type === "Identifier" ? property.key.name : property.key.value,
          ),
      )
    ) {
      otherUnsupportedHook = true;
      unsupportedHookScopes.add(scope);
    }
    if (
      fileReferencesUnsupported &&
      (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") &&
      node.computed &&
      node.property.type !== "StringLiteral" &&
      hookNamespace(node.object, hooks)
    ) {
      otherUnsupportedHook = true;
      unsupportedHookScopes.add(scope);
    }
    const name =
      node.type === "CallExpression" || node.type === "OptionalCallExpression"
        ? hookName(node.callee, hooks)
        : null;
    if (
      directCalls &&
      name &&
      (!eachHookNames.has(name) || fileReferencesUnsupported) &&
      (node.type === "CallExpression" || node.type === "OptionalCallExpression")
    ) {
      const argument = node.arguments[0];
      const callback =
        argument?.type === "Identifier" ? scannedFunctions.get(argument.name) : argument;
      const imported = argument?.type === "Identifier" && bindings.locals.get(argument.name);
      const importedModule = imported && helper(imported.request);
      const hookBody = imported
        ? importedModule && helperExport(importedModule.program, imported.member)
        : callback;
      const isFunction =
        hookBody &&
        (hookBody.type === "FunctionDeclaration" ||
          hookBody.type === "FunctionExpression" ||
          hookBody.type === "ArrowFunctionExpression");
      if (
        eachHookNames.has(name) &&
        fileReferencesUnsupported &&
        (!isFunction || makesCall(hookBody.body))
      ) {
        otherUnsupportedHook = true;
        unsupportedHookScopes.add(scope);
      } else if (
        callback &&
        (callback.type === "FunctionDeclaration" ||
          callback.type === "FunctionExpression" ||
          callback.type === "ArrowFunctionExpression")
      ) {
        const hookFunctions = new Map(scannedFunctions);
        for (const name of localNames(callback)) hookFunctions.delete(name);
        if (callback.body.type === "BlockStatement")
          for (const statement of callback.body.body) {
            if (statement.type === "FunctionDeclaration" && statement.id)
              hookFunctions.set(statement.id.name, statement);
            if (statement.type === "VariableDeclaration")
              for (const declaration of statement.declarations)
                if (
                  declaration.id.type === "Identifier" &&
                  (declaration.init?.type === "ArrowFunctionExpression" ||
                    declaration.init?.type === "FunctionExpression")
                )
                  hookFunctions.set(declaration.id.name, declaration.init);
          }
        if (
          hasUnsupported(
            callback.body,
            scopedBindings(callback, bindings),
            true,
            possibleShould,
            new Set(),
            hookFunctions,
          )
        ) {
          if (afterAllNames.has(name)) afterAllUnsupported = true;
          else otherUnsupportedHook = true;
          if (eachHookNames.has(name)) unsupportedHookScopes.add(scope);
        }
      } else if (
        !imported ||
        unsupportedHelper(imported.request, imported.member, possibleShould)
      ) {
        if (afterAllNames.has(name)) afterAllUnsupported = true;
        else otherUnsupportedHook = true;
        if (eachHookNames.has(name)) unsupportedHookScopes.add(scope);
      }
    }
    if (fileReferencesUnsupported && parent && eachHookNames.has(hookName(node, hooks) ?? "")) {
      const reference =
        node.type !== "Identifier" ||
        !(
          ((parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") &&
            parent.property === node &&
            !parent.computed) ||
          (parent.type === "ObjectProperty" &&
            ((parent.key === node && !parent.computed) || grandparent?.type === "ObjectPattern")) ||
          ((parent.type === "ObjectMethod" ||
            parent.type === "ClassMethod" ||
            parent.type === "ClassProperty") &&
            parent.key === node &&
            !parent.computed) ||
          (parent.type === "VariableDeclarator" && parent.id === node) ||
          parent.type === "ImportSpecifier" ||
          parent.type === "ImportDefaultSpecifier" ||
          parent.type === "ImportNamespaceSpecifier" ||
          parent.type === "ExportNamespaceSpecifier" ||
          parent.type === "PrivateName" ||
          parent.type === "ImportAttribute" ||
          (parent.type === "TSEnumMember" && parent.id === node) ||
          (parent.type === "ExportSpecifier" &&
            (parent.local !== node ||
              (grandparent?.type === "ExportNamedDeclaration" && !!grandparent.source))) ||
          parent.type === "ObjectPattern" ||
          parent.type === "ArrayPattern" ||
          parent.type === "LabeledStatement" ||
          parent.type === "BreakStatement" ||
          parent.type === "ContinueStatement" ||
          (parent.type === "AssignmentExpression" && parent.left === node)
        );
      const directCall =
        (parent.type === "CallExpression" || parent.type === "OptionalCallExpression") &&
        parent.callee === node;
      if (reference && !directCall) {
        otherUnsupportedHook = true;
        unsupportedHookScopes.add(scope);
      }
    }
    if (hookExpression(node) !== node && hookName(node, hooks)) return;
    for (const child of children(node))
      inspectHooks(child, scope, bindings, hooks, directCalls, node, parent);
  };
  if (runnable.length > 0)
    inspectHooks(program, program, global, { names: hookNames, namespaces: hookNamespaces }, true);
  for (const test of runnable) {
    if (
      !unsupportedHookScopes.has(program) &&
      !test.chain.some(
        (block) => block.suiteCallback && unsupportedHookScopes.has(block.suiteCallback),
      )
    )
      continue;
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const fact = facts.get(key);
    if (fact) fact.unsupported = true;
  }
  const shared = new Set<string>();
  if (program.type === "Program")
    for (const statement of program.body) {
      const declaration =
        statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
      if (declaration?.type === "VariableDeclaration" && declaration.kind !== "const")
        for (const item of declaration.declarations)
          for (const name of parameterNames(item.id)) shared.add(name);
    }
  const escaped = new Set<string>();
  const findWrites = (node: Node, shadowed: ReadonlySet<string>) => {
    if (node.type === "AssignmentExpression")
      for (const name of parameterNames(node.left))
        if (shared.has(name) && !shadowed.has(name)) escaped.add(name);
    for (const child of children(node)) findWrites(child, shadowed);
  };
  for (const test of suite.tests) {
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const body = test.counts?.proofBody;
    if (facts.get(key)?.unsupported && body) {
      const shadowed = new Set(test.callback?.params.flatMap(parameterNames) ?? []);
      if (body.type === "BlockStatement")
        for (const statement of body.body) {
          if (statement.type === "VariableDeclaration")
            for (const declaration of statement.declarations)
              for (const name of parameterNames(declaration.id)) shadowed.add(name);
          if (statement.type === "FunctionDeclaration" && statement.id)
            shadowed.add(statement.id.name);
        }
      findWrites(body, shadowed);
    }
  }
  const referencesEscaped = (node: Node, parent?: Node): boolean => {
    if (
      node.type === "Identifier" &&
      escaped.has(node.name) &&
      !(parent?.type === "MemberExpression" && parent.property === node && !parent.computed) &&
      !(
        parent?.type === "ObjectProperty" &&
        parent.key === node &&
        !parent.computed &&
        !parent.shorthand
      )
    )
      return true;
    return [...children(node)].some((child) => referencesEscaped(child, node));
  };
  for (const test of suite.tests) {
    if (!test.counts?.proofBody) continue;
    const shadowed = test.callback?.params.flatMap(parameterNames) ?? [];
    if (shadowed.some((name) => escaped.has(name))) continue;
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const fact = facts.get(key);
    if (fact && referencesEscaped(test.counts.proofBody)) fact.unsupported = true;
  }
  const collection = (node: Node, bindings: Bindings): boolean => {
    if (testBodies.has(node)) return false;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    )
      return false;
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const root = memberPath(node.callee)?.[0];
      if (
        root &&
        bindings.assertions.has(root) &&
        !(
          bindings.chai.has(root) &&
          ["should", "Should"].includes(memberPath(node.callee)?.at(-1) ?? "")
        )
      )
        return true;
      if (
        node.callee.type === "MemberExpression" &&
        request(node.callee.object) &&
        unsupportedModule(request(node.callee.object) as string)
      )
        return true;
    }
    return [...children(node)].some((child) => collection(child, bindings));
  };
  const collectionImport = (node: Node): boolean => {
    if (testBodies.has(node)) return false;
    if (
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression") &&
      !suiteCallbacks.has(node)
    )
      return false;
    if (node.type === "ImportDeclaration" && unsupportedModule(node.source.value)) return true;
    const module = request(node);
    if (module && unsupportedModule(module)) return true;
    return [...children(node)].some(collectionImport);
  };
  const unsupportedSuites = new Set(
    suite.blocks.filter(
      (block) => block.suiteCallback && collection(block.suiteCallback.body, global),
    ),
  );
  const unsupportedFile = collection(program, global);
  for (const test of suite.tests) {
    if (!unsupportedFile && !test.chain.some((block) => unsupportedSuites.has(block))) continue;
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const fact = facts.get(key);
    if (fact) fact.unsupported = true;
  }
  const writes = new Set<string>();
  let unknownWrite = false;
  const all = emptyBindings();
  collect(program, all, false);
  const shadowsFilename = (node: Node): boolean => {
    if (node.type === "VariableDeclarator" && parameterNames(node.id).includes("__filename"))
      return true;
    if (
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression") &&
      node.params.some((param) => parameterNames(param).includes("__filename"))
    )
      return true;
    if (
      node.type === "ImportDeclaration" &&
      node.specifiers.some((specifier) => specifier.local.name === "__filename")
    )
      return true;
    return [...children(node)].some(shadowsFilename);
  };
  const filenameShadowed = shadowsFilename(program);
  const functionsIn = (body: Node, skipTests = false) => {
    const found = new Map<string, Fn | null>();
    const addFunction = (name: string, fn: Fn) => found.set(name, found.has(name) ? null : fn);
    const visit = (node: Node) => {
      if (skipTests && testBodies.has(node)) return;
      if (node.type === "FunctionDeclaration" && node.id) addFunction(node.id.name, node);
      if (
        node.type === "VariableDeclarator" &&
        node.id.type === "Identifier" &&
        (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression")
      )
        addFunction(node.id.name, node.init);
      for (const child of children(node)) visit(child);
    };
    visit(body);
    return found;
  };
  const functions = functionsIn(program, true);
  const active = new Set<Node>();
  function collectTargetWrites(module: NonNullable<ReturnType<typeof helper>>, target: Node) {
    const fn =
      target.type === "FunctionDeclaration" ||
      target.type === "FunctionExpression" ||
      target.type === "ArrowFunctionExpression";
    if (!fn) unknownWrite = true;
    collectWrites(
      fn ? target.body : target,
      module.bindings,
      module.path,
      false,
      shadowsFilename(module.program),
      functionsIn(module.program),
      true,
    );
    collectExportedWrites(module);
  }
  const collectWrites = (
    node: Node,
    bindings: Bindings,
    sourceFile: string,
    followLocal: boolean,
    filenameBlocked: boolean,
    available: ReadonlyMap<string, Fn | null>,
    skipFunctions = false,
  ) => {
    if (
      skipFunctions &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression")
    )
      return;
    if (node.type === "IfStatement") {
      collectWrites(
        node.test,
        bindings,
        sourceFile,
        followLocal,
        filenameBlocked,
        available,
        skipFunctions,
      );
      const condition = literalTruthiness(node.test);
      if (condition !== false)
        collectWrites(
          node.consequent,
          bindings,
          sourceFile,
          followLocal,
          filenameBlocked,
          available,
          skipFunctions,
        );
      if (condition !== true && node.alternate)
        collectWrites(
          node.alternate,
          bindings,
          sourceFile,
          followLocal,
          filenameBlocked,
          available,
          skipFunctions,
        );
      return;
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const path = memberPath(node.callee);
      const root = path?.[0];
      const directModule =
        node.callee.type === "MemberExpression" ? request(node.callee.object) : null;
      const method =
        root && (bindings.writers.get(root) ?? (bindings.fs.has(root) ? path?.at(-1) : undefined));
      const directMethod =
        ["fs", "node:fs", "fs/promises", "node:fs/promises"].includes(directModule ?? "") &&
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier"
          ? node.callee.property.name
          : undefined;
      let memberRoot: Node = node.callee;
      while (
        memberRoot.type === "MemberExpression" ||
        memberRoot.type === "OptionalMemberExpression"
      )
        memberRoot = memberRoot.object;
      if (!path && memberRoot.type === "Identifier" && bindings.fs.has(memberRoot.name))
        unknownWrite = true;
      const writer = method ?? directMethod;
      if (writer && writeMethods.has(writer)) {
        const indices = /^(?:rename|copyFile|link|symlink)/.test(writer) ? [0, 1] : [0];
        for (const index of indices) {
          const target = node.arguments[index];
          if (target?.type === "StringLiteral") writes.add(resolve(cwd, target.value));
          else if (
            target?.type === "Identifier" &&
            target.name === "__filename" &&
            !filenameBlocked
          )
            writes.add(isAbsolute(sourceFile) ? sourceFile : resolve(cwd, sourceFile));
          else unknownWrite = true;
        }
      }
      if (root && bindings.locals.has(root) && followLocal) {
        const binding = bindings.locals.get(root) as Local;
        const module = helper(binding.request);
        const target = module && helperExport(module.program, binding.member ?? path?.[1] ?? null);
        if (!module || !target) unknownWrite = true;
        else collectTargetWrites(module, target);
      }
      if (node.callee.type === "MemberExpression" && followLocal) {
        const local = request(node.callee.object);
        if (local?.startsWith("./") || local?.startsWith("../")) {
          const module = helper(local);
          const member =
            !node.callee.computed && node.callee.property.type === "Identifier"
              ? node.callee.property.name
              : null;
          const target = module && member && helperExport(module.program, member);
          if (!module || !target) unknownWrite = true;
          else collectTargetWrites(module, target);
        }
      }
      if (root && available.has(root)) {
        const fn = available.get(root);
        if (!fn) unknownWrite = true;
        else if (!active.has(fn)) {
          active.add(fn);
          collectWrites(
            fn.body,
            bindings,
            sourceFile,
            followLocal,
            filenameBlocked,
            available,
            true,
          );
          active.delete(fn);
        }
      }
      for (const argument of node.arguments) {
        if (
          (argument.type === "FunctionExpression" || argument.type === "ArrowFunctionExpression") &&
          !testBodies.has(argument.body)
        )
          collectWrites(
            argument.body,
            bindings,
            sourceFile,
            followLocal,
            filenameBlocked,
            available,
            true,
          );
      }
    }
    for (const child of children(node))
      collectWrites(
        child,
        bindings,
        sourceFile,
        followLocal,
        filenameBlocked,
        available,
        skipFunctions,
      );
  };
  const visitedHelpers = new Set<string>();
  function collectExportedWrites(module: NonNullable<ReturnType<typeof helper>>) {
    if (visitedHelpers.has(module.path) || module.program.type !== "Program") return;
    visitedHelpers.add(module.path);
    const available = functionsIn(module.program);
    const inspect = (value: Node) => {
      const fn =
        value.type === "FunctionDeclaration" ||
        value.type === "FunctionExpression" ||
        value.type === "ArrowFunctionExpression"
          ? value
          : value.type === "Identifier"
            ? available.get(value.name)
            : null;
      if (fn)
        collectWrites(
          fn.body,
          module.bindings,
          module.path,
          false,
          shadowsFilename(module.program),
          available,
          true,
        );
    };
    for (const statement of module.program.body) {
      if (statement.type === "ExportDefaultDeclaration") inspect(statement.declaration);
      if (statement.type === "ExportNamedDeclaration") {
        const declaration = statement.declaration;
        if (declaration?.type === "FunctionDeclaration") inspect(declaration);
        if (declaration?.type === "VariableDeclaration")
          for (const item of declaration.declarations) if (item.init) inspect(item.init);
        for (const specifier of statement.specifiers)
          if (specifier.type === "ExportSpecifier" && specifier.local.type === "Identifier")
            inspect(specifier.local);
      }
      if (
        statement.type !== "ExpressionStatement" ||
        statement.expression.type !== "AssignmentExpression"
      )
        continue;
      const assignment = statement.expression;
      const path = memberPath(assignment.left)?.join(".");
      if (path?.startsWith("exports.") || path?.startsWith("module.exports."))
        inspect(assignment.right);
      else if (path === "module.exports") {
        if (assignment.right.type === "ObjectExpression") {
          for (const property of assignment.right.properties)
            if (property.type === "ObjectProperty") inspect(property.value);
        } else inspect(assignment.right);
      }
    }
  }
  collectWrites(program, all, file, true, filenameShadowed, functions, true);
  for (const test of suite.tests) {
    const body = test.counts?.proofBody;
    if (isDefinitelySkipped(test) || !body) continue;
    const available = new Map(functions);
    if (body.type === "BlockStatement") {
      for (const statement of body.body) {
        if (statement.type === "FunctionDeclaration" && statement.id)
          available.set(statement.id.name, statement);
        if (statement.type !== "VariableDeclaration") continue;
        for (const declaration of statement.declarations) {
          for (const name of parameterNames(declaration.id))
            if (available.has(name)) available.set(name, null);
          if (
            declaration.id.type === "Identifier" &&
            (declaration.init?.type === "ArrowFunctionExpression" ||
              declaration.init?.type === "FunctionExpression")
          )
            available.set(declaration.id.name, declaration.init);
        }
      }
    }
    collectWrites(body, all, file, true, filenameShadowed, available, true);
  }
  for (const request of requests) {
    const module = helper(request);
    if (!module) unknownWrite = true;
    else
      collectWrites(
        module.program,
        module.bindings,
        module.path,
        false,
        shadowsFilename(module.program),
        functionsIn(module.program),
        true,
      );
  }
  return {
    tests: [...facts.values()],
    unknownRegistrations,
    collectionUnsupported:
      collectionImport(program) ||
      [...requests].some((request) => {
        const module = helper(request);
        return module ? collectionImport(module.program) : false;
      }),
    onlyAfterAllUnsupported:
      afterAllUnsupported &&
      !otherUnsupportedHook &&
      !unknownRegistrations &&
      ![...facts.values()].some((fact) => fact.unsupported),
    sourceWrites: unknownWrite ? null : [...writes],
  };
}

function define(functions: Map<string, Fn | null>, name: string, fn: Fn) {
  functions.set(name, functions.has(name) ? null : fn);
}

function parameterNames(node: Node): string[] {
  if (node.type === "Identifier") return [node.name];
  if (node.type === "RestElement") return parameterNames(node.argument);
  if (node.type === "AssignmentPattern") return parameterNames(node.left);
  if (node.type === "TSParameterProperty") return parameterNames(node.parameter);
  if (node.type === "ObjectPattern")
    return node.properties.flatMap((property) =>
      property.type === "RestElement"
        ? parameterNames(property.argument)
        : parameterNames(property.value),
    );
  if (node.type === "ArrayPattern")
    return node.elements.flatMap((element) => (element ? parameterNames(element) : []));
  return [];
}

function numericSort(args: CallExpression["arguments"], table: Node | null | undefined): boolean {
  if (
    table?.type !== "ArrayExpression" ||
    !table.elements.every((item) => item?.type === "NumericLiteral")
  )
    return false;
  if (args.length === 0) return true;
  const comparator = args[0];
  if (
    args.length !== 1 ||
    comparator?.type !== "ArrowFunctionExpression" ||
    comparator.async ||
    comparator.params.length !== 2
  )
    return false;
  const [left, right] = comparator.params;
  const body = comparator.body;
  return (
    left?.type === "Identifier" &&
    right?.type === "Identifier" &&
    body.type === "BinaryExpression" &&
    body.operator === "-" &&
    body.left.type === "Identifier" &&
    body.right.type === "Identifier" &&
    ((body.left.name === left.name && body.right.name === right.name) ||
      (body.left.name === right.name && body.right.name === left.name))
  );
}

type ResolvedValue =
  | { kind: "function"; fn: Fn }
  | { kind: "options"; object: Extract<Node, { type: "ObjectExpression" }>; references: string[] }
  | { kind: "other" | "unknown" };

function inScope(value: Node, use: Node, scopes: WeakMap<Node, Node>): boolean {
  const scope = scopes.get(value);
  return (
    scope?.start != null &&
    scope.end != null &&
    use.start != null &&
    use.end != null &&
    scope.start <= use.start &&
    use.end <= scope.end
  );
}

function resolveValue(
  node: Node,
  functions: Map<string, Fn | null>,
  constants: Map<string, Node | null>,
  seen: Set<Node> = new Set(),
  shadowed: ReadonlySet<string> = new Set(),
  scopes: WeakMap<Node, Node> = new WeakMap(),
): ResolvedValue {
  if (seen.has(node)) return { kind: "unknown" };
  seen.add(node);
  if (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration"
  ) {
    return { kind: "function", fn: node };
  }
  if (node.type === "ObjectExpression") return { kind: "options", object: node, references: [] };
  if (node.type === "NumericLiteral" || node.type === "StringLiteral") return { kind: "other" };
  if (
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "ParenthesizedExpression"
  ) {
    return resolveValue(node.expression, functions, constants, seen, shadowed, scopes);
  }
  if (node.type === "Identifier") {
    if (shadowed.has(node.name)) return { kind: "unknown" };
    const fn = functions.get(node.name);
    if (fn && inScope(fn, node, scopes)) return { kind: "function", fn };
    const value = constants.get(node.name);
    if (!value || !inScope(value, node, scopes)) return { kind: "unknown" };
    const resolved = resolveValue(value, functions, constants, seen, shadowed, scopes);
    return resolved.kind === "options"
      ? { ...resolved, references: [node.name, ...resolved.references] }
      : resolved;
  }
  if (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    !shadowed.has(node.callee.name) &&
    node.arguments.length === 0
  ) {
    const fn = functions.get(node.callee.name);
    if (fn && inScope(fn, node, scopes) && fn.params.length === 0) {
      const body = fn.body;
      const returned =
        body.type !== "BlockStatement"
          ? body
          : body.body.length === 1 && body.body[0]?.type === "ReturnStatement"
            ? body.body[0].argument
            : null;
      if (returned) return resolveValue(returned, functions, constants, seen, shadowed, scopes);
    }
  }
  return { kind: "unknown" };
}

function runtimeSkip(
  fn: Fn,
  context: string | null,
  contextIndex: number,
): { label: string; mayRun: boolean } | null {
  const param = fn.params[contextIndex];
  let skipName: string | undefined;
  if (param?.type === "ObjectPattern") {
    for (const property of param.properties) {
      if (
        property.type === "ObjectProperty" &&
        property.key.type === "Identifier" &&
        property.key.name === "skip" &&
        property.value.type === "Identifier"
      ) {
        skipName = property.value.name;
      }
    }
  }
  const match = (node: Node): { label: string; mayRun: boolean } | null => {
    if (node.type !== "CallExpression") return null;
    const path = memberPath(node.callee);
    const isContextSkip =
      context !== null && path?.length === 2 && path[0] === context && path[1] === "skip";
    const isDestructuredSkip = skipName !== undefined && path?.length === 1 && path[0] === skipName;
    if (!isContextSkip && !isDestructuredSkip) return null;
    const condition = node.arguments[0];
    if (condition?.type === "BooleanLiteral" && !condition.value) return null;
    return {
      label: isContextSkip ? `${context}.skip()` : `${skipName}()`,
      mayRun: condition !== undefined && condition.type !== "BooleanLiteral",
    };
  };
  const visit = (node: Node, conditional: boolean): { label: string; mayRun: boolean } | null => {
    const found = match(node);
    if (found) return { ...found, mayRun: conditional || found.mayRun };
    if (
      node !== fn.body &&
      (node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression" ||
        node.type === "FunctionDeclaration")
    )
      return null;
    for (const child of children(node)) {
      const result = visit(
        child,
        conditional ||
          node.type === "IfStatement" ||
          node.type === "ConditionalExpression" ||
          node.type === "LogicalExpression",
      );
      if (result && !result.mayRun) return result;
      if (result) return result;
    }
    return null;
  };
  return visit(fn.body, false);
}

function isApiName(name: string): boolean {
  return TEST_FUNCTIONS.has(name) || SUITE_FUNCTIONS.has(name);
}

function resolveApi(
  callee: CallExpression["callee"],
  aliases: Map<string, string>,
  namespaces: Set<string>,
  constants: Map<string, Node | null>,
  mutations: Map<string, TableMutation[]>,
  shadowed: ReadonlySet<string> = new Set(),
  scopes: WeakMap<Node, Node> = new WeakMap(),
  wrapperApi?: string,
  orderKnown = true,
): Api | undefined {
  const modifiers: {
    name: string;
    args: CallExpression["arguments"] | null;
    table: TemplateLiteral | null;
  }[] = [];
  let args: CallExpression["arguments"] | null = null;
  let table: TemplateLiteral | null = null;
  let node: Node = callee;
  for (;;) {
    if (node.type === "CallExpression") {
      args = node.arguments;
      node = node.callee;
    } else if (node.type === "TaggedTemplateExpression") {
      args = null;
      table = node.quasi;
      node = node.tag;
    } else if (
      node.type === "MemberExpression" &&
      !node.computed &&
      node.property.type === "Identifier"
    ) {
      modifiers.unshift({ name: node.property.name, args, table });
      args = null;
      table = null;
      node = node.object;
    } else break;
  }
  if (node.type !== "Identifier") return undefined;
  if (shadowed.has(node.name) && !wrapperApi) return undefined;
  const namespaceName = namespaces.has(node.name) ? modifiers.shift()?.name : undefined;
  const localNamespace = aliases.has(`${node.name}.*`);
  const name =
    wrapperApi ??
    (namespaceName && localNamespace
      ? aliases.get(`${node.name}.${namespaceName}`)
      : namespaceName && isApiName(namespaceName)
        ? namespaceName
        : (aliases.get(node.name) ?? (isApiName(node.name) ? node.name : undefined)));
  if (name === undefined) return undefined;
  if (!modifiers.every((modifier) => MODIFIERS.has(modifier.name))) return undefined;

  let skip = name.startsWith("x") ? name : null;
  let skipMayRun = false;
  let each: Api["each"] = null;
  for (const { name: modifier, args: modifierArgs, table: tagged } of modifiers) {
    const [first] = modifierArgs ?? [];
    const literal = first?.type === "BooleanLiteral" ? first.value : undefined;
    if (modifier === "skip" || modifier === "todo") {
      skip = `${name}.${modifier}`;
      skipMayRun = false;
    } else if (modifier === "skipIf" || modifier === "runIf") {
      const shouldSkip =
        literal === undefined ? undefined : modifier === "skipIf" ? literal : !literal;
      skip = shouldSkip === false ? null : `${name}.${modifier}`;
      skipMayRun = shouldSkip === undefined;
    }
    if (modifier === "each" || modifier === "for") {
      const info = tagged
        ? taggedRows(tagged)
        : tableRows(
            first,
            constants,
            mutations,
            callee.start ?? 0,
            shadowed,
            new Set(),
            scopes,
            orderKnown,
          );
      each = { label: `${name}.${modifier}`, ...info };
    }
  }
  const only = name.startsWith("f")
    ? name
    : modifiers.some((modifier) => modifier.name === "only")
      ? `${name}.only`
      : null;
  return { suite: SUITE_FUNCTIONS.has(name), skip, skipMayRun, only, each };
}

function stripType(node: Node | null | undefined): Node | null | undefined {
  while (
    node &&
    (node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSTypeAssertion" ||
      node.type === "TSNonNullExpression" ||
      node.type === "ParenthesizedExpression")
  )
    node = node.expression;
  return node;
}

function tableRows(
  node: Node | null | undefined,
  constants: Map<string, Node | null>,
  mutations: Map<string, TableMutation[]>,
  at: number,
  shadowed: ReadonlySet<string> = new Set(),
  seen: Set<Node> = new Set(),
  scopes: WeakMap<Node, Node> = new WeakMap(),
  orderKnown = true,
): { rows: number | null; signature: string | null } {
  const safeFreeze = !shadowed.has("Object") && !constants.has("Object");
  if (node && seen.has(node)) return { rows: null, signature: null };
  if (node) seen.add(node);
  if (
    safeFreeze &&
    node?.type === "CallExpression" &&
    memberPath(node.callee)?.join(".") === "Object.freeze" &&
    node.arguments.length === 1
  ) {
    return tableRows(
      node.arguments[0],
      constants,
      mutations,
      at,
      shadowed,
      seen,
      scopes,
      orderKnown,
    );
  }
  if (node?.type !== "Identifier") return arrayRows(node, [], safeFreeze);
  if (shadowed.has(node.name)) return { rows: null, signature: null };
  const appended: Node[] = [];
  for (const change of mutations.get(node.name) ?? []) {
    if (!orderKnown) return { rows: null, signature: null };
    if (change.topLevel && change.at > at) continue;
    if (!change.append) return { rows: null, signature: null };
    appended.push(...change.append);
  }
  const value = constants.get(node.name);
  if (!value || !inScope(value, node, scopes)) return { rows: null, signature: null };
  if (
    appended.length === 0 &&
    value?.type === "CallExpression" &&
    safeFreeze &&
    memberPath(value.callee)?.join(".") === "Object.freeze"
  ) {
    return tableRows(value, constants, mutations, at, shadowed, seen, scopes, orderKnown);
  }
  return arrayRows(value, appended, safeFreeze);
}

function arrayRows(
  node: Node | null | undefined,
  appended: Node[] = [],
  safeFreeze = true,
): {
  rows: number | null;
  signature: string | null;
} {
  node = stripType(node);
  if (
    safeFreeze &&
    node?.type === "CallExpression" &&
    memberPath(node.callee)?.join(".") === "Object.freeze" &&
    node.arguments.length === 1
  ) {
    return arrayRows(node.arguments[0], appended, safeFreeze);
  }
  const elements = node?.type === "ArrayExpression" ? [...node.elements, ...appended] : [];
  if (
    node?.type !== "ArrayExpression" ||
    elements.some((element) => element === null || element.type === "SpreadElement")
  ) {
    return { rows: null, signature: null };
  }
  const values = elements.map((element) => element && staticValue(element));
  return {
    rows: elements.length,
    signature: values.every((value) => value !== null) ? JSON.stringify(values.sort()) : null,
  };
}

function taggedRows(template: TemplateLiteral): { rows: number | null; signature: string | null } {
  let raw = "";
  template.quasis.forEach((quasi, index) => {
    raw += quasi.value.cooked ?? quasi.value.raw;
    if (index < template.expressions.length) raw += `\uE000${index}\uE001`;
  });
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const [header, ...rows] = lines;
  if (
    !header ||
    header.includes("\uE000") ||
    rows.length === 0 ||
    rows.some((row) => !row.includes("\uE000"))
  ) {
    return { rows: null, signature: null };
  }
  let known = true;
  const values = rows.map((row) =>
    row
      .replace(/\uE000(\d+)\uE001/g, (_match, index: string) => {
        const expression = template.expressions[Number(index)];
        const value = expression ? staticValue(expression) : null;
        if (value === null) known = false;
        return value ?? "?";
      })
      .replace(/\s+/g, ""),
  );
  return {
    rows: rows.length,
    signature: known ? JSON.stringify([header.replace(/\s+/g, ""), values.sort()]) : null,
  };
}

function staticValue(node: Node): string | null {
  const value = stripType(node);
  if (!value) return null;
  node = value;
  if (
    node.type === "StringLiteral" ||
    node.type === "NumericLiteral" ||
    node.type === "BooleanLiteral" ||
    node.type === "BigIntLiteral"
  ) {
    return JSON.stringify([
      node.type,
      typeof node.value === "bigint" ? String(node.value) : node.value,
    ]);
  }
  if (node.type === "NullLiteral") return "null";
  if (node.type === "UnaryExpression" && (node.operator === "-" || node.operator === "+")) {
    const value = staticValue(node.argument);
    return value === null ? null : JSON.stringify([node.operator, value]);
  }
  if (node.type === "ArrayExpression") {
    const values = node.elements.map((item) =>
      item && item.type !== "SpreadElement" ? staticValue(item) : null,
    );
    return values.every((value) => value !== null) ? JSON.stringify(values) : null;
  }
  if (node.type === "ObjectExpression") {
    const values = node.properties.map((property) => {
      if (property.type !== "ObjectProperty" || property.computed) return null;
      const key =
        property.key.type === "Identifier"
          ? property.key.name
          : property.key.type === "StringLiteral"
            ? property.key.value
            : null;
      const value = staticValue(property.value);
      return key === null || value === null ? null : [key, value];
    });
    return values.every((value) => value !== null) ? JSON.stringify(values) : null;
  }
  return null;
}

function generatedRows(
  loop: Node,
  registration: CallExpression,
  constants: Map<string, Node | null>,
  mutations: Map<string, TableMutation[]>,
  scopes: WeakMap<Node, Node>,
): GeneratedRow[] | null {
  let variable: string | null = null;
  let indexVariable: string | null = null;
  let rows: Node;
  let skipsHoles = false;
  if (
    loop.type === "ForOfStatement" &&
    !loop.await &&
    loop.left.type === "VariableDeclaration" &&
    loop.left.kind === "const" &&
    loop.left.declarations.length === 1 &&
    loop.left.declarations[0]?.id.type === "Identifier"
  ) {
    variable = loop.left.declarations[0].id.name;
    const statement =
      loop.body.type === "BlockStatement" && loop.body.body.length === 1
        ? loop.body.body[0]
        : loop.body;
    if (statement?.type !== "ExpressionStatement" || statement.expression !== registration)
      return null;
    rows = loop.right;
  } else if (
    loop.type === "CallExpression" &&
    loop.callee.type === "MemberExpression" &&
    !loop.callee.computed &&
    loop.callee.property.type === "Identifier" &&
    loop.callee.property.name === "forEach"
  ) {
    const callback = loop.arguments[0];
    if (
      !callback ||
      (callback.type !== "ArrowFunctionExpression" && callback.type !== "FunctionExpression") ||
      callback.async ||
      callback.generator ||
      callback.params.length > 2 ||
      (callback.params[0] && callback.params[0].type !== "Identifier") ||
      (callback.params[1] && callback.params[1].type !== "Identifier")
    )
      return null;
    variable = callback.params[0]?.type === "Identifier" ? callback.params[0].name : null;
    indexVariable = callback.params[1]?.type === "Identifier" ? callback.params[1].name : null;
    const statement =
      callback.body.type === "BlockStatement" && callback.body.body.length === 1
        ? callback.body.body[0]
        : callback.body;
    if (
      statement !== registration &&
      (statement?.type !== "ExpressionStatement" || statement.expression !== registration)
    )
      return null;
    rows = loop.callee.object;
    skipsHoles = true;
  } else return null;
  if (rows.type === "Identifier") {
    if (mutations.get(rows.name)?.length) return null;
    const value = constants.get(rows.name);
    if (!value || !inScope(value, rows, scopes)) return null;
    rows = value;
  }
  if (rows.type !== "ArrayExpression") return null;
  const title = registration.arguments[0];
  if (!title) return null;
  type Primitive = string | number | boolean | null;
  type Static = Primitive | Record<string, Primitive>;
  const evaluate = (node: Node, value: Static | undefined, index: number): Static | undefined => {
    if (
      node.type === "StringLiteral" ||
      node.type === "NumericLiteral" ||
      node.type === "BooleanLiteral"
    )
      return node.value;
    if (node.type === "NullLiteral") return null;
    if (node.type === "Identifier" && node.name === variable) return value;
    if (node.type === "Identifier" && node.name === indexVariable) return index;
    if (node.type === "ObjectExpression") {
      const result: Record<string, Primitive> = Object.create(null);
      for (const property of node.properties) {
        if (property.type !== "ObjectProperty" || property.computed) return undefined;
        const key =
          property.key.type === "Identifier"
            ? property.key.name
            : property.key.type === "StringLiteral"
              ? property.key.value
              : null;
        if (key === null || key === "__proto__") return undefined;
        const item = evaluate(property.value, value, index);
        if (item === undefined || (item !== null && typeof item === "object")) return undefined;
        result[key] = item;
      }
      return result;
    }
    if (
      node.type === "MemberExpression" &&
      !node.computed &&
      node.object.type === "Identifier" &&
      node.object.name === variable &&
      node.property.type === "Identifier" &&
      value !== null &&
      typeof value === "object" &&
      Object.hasOwn(value, node.property.name)
    )
      return value[node.property.name];
    if (node.type === "UnaryExpression" && (node.operator === "+" || node.operator === "-")) {
      const operand = evaluate(node.argument, value, index);
      return typeof operand === "number" ? (node.operator === "-" ? -operand : operand) : undefined;
    }
    if (node.type === "BinaryExpression" && node.operator === "+") {
      const left = evaluate(node.left, value, index);
      const right = evaluate(node.right, value, index);
      if (
        left === undefined ||
        right === undefined ||
        (left !== null && typeof left === "object") ||
        (right !== null && typeof right === "object")
      )
        return undefined;
      return typeof left === "string" || typeof right === "string"
        ? String(left) + String(right)
        : Number(left) + Number(right);
    }
    if (node.type === "TemplateLiteral") {
      let result = node.quasis[0]?.value.cooked ?? "";
      for (let i = 0; i < node.expressions.length; i++) {
        const expression = node.expressions[i];
        const part = expression && evaluate(expression, value, index);
        if (part === undefined || (part !== null && typeof part === "object")) return undefined;
        result += String(part) + (node.quasis[i + 1]?.value.cooked ?? "");
      }
      return result;
    }
    return undefined;
  };
  const result: GeneratedRow[] = [];
  for (const [index, row] of rows.elements.entries()) {
    if (!row && skipsHoles) continue;
    if (!row || row.type === "SpreadElement") return null;
    const value = evaluate(row, undefined, index);
    const name = evaluate(title, value, index);
    result.push({
      title:
        name === undefined || (name !== null && typeof name === "object") ? null : String(name),
      value: value === undefined ? null : JSON.stringify(value),
      index,
    });
  }
  return result;
}

function parameterizedRows(
  registration: CallExpression,
  constants: Map<string, Node | null>,
  mutations: Map<string, TableMutation[]>,
  scopes: WeakMap<Node, Node>,
): GeneratedRow[] | null {
  const title = registration.arguments[0];
  if (title?.type !== "StringLiteral") return null;
  let callee: Node = registration.callee;
  let table: Node | undefined;
  let tagged: TemplateLiteral | undefined;
  let method: "each" | "for" | undefined;
  while (
    callee.type === "CallExpression" ||
    callee.type === "MemberExpression" ||
    callee.type === "TaggedTemplateExpression"
  ) {
    if (
      callee.type === "TaggedTemplateExpression" &&
      callee.tag.type === "MemberExpression" &&
      !callee.tag.computed &&
      callee.tag.property.type === "Identifier" &&
      (callee.tag.property.name === "each" || callee.tag.property.name === "for")
    ) {
      tagged = callee.quasi;
      method = callee.tag.property.name;
      break;
    }
    if (
      callee.type === "CallExpression" &&
      callee.callee.type === "MemberExpression" &&
      !callee.callee.computed &&
      callee.callee.property.type === "Identifier" &&
      (callee.callee.property.name === "each" || callee.callee.property.name === "for")
    ) {
      table = callee.arguments[0];
      method = callee.callee.property.name;
      break;
    }
    callee =
      callee.type === "CallExpression"
        ? callee.callee
        : callee.type === "TaggedTemplateExpression"
          ? callee.tag
          : callee.object;
  }
  table = stripType(table) ?? undefined;
  if (table?.type === "Identifier") {
    if (mutations.get(table.name)?.length) return null;
    const value = constants.get(table.name);
    if (!value || !inScope(value, table, scopes)) return null;
    table = stripType(value) ?? undefined;
  }
  if (!tagged && table?.type !== "ArrayExpression") return null;
  type StaticValue =
    | string
    | number
    | boolean
    | null
    | StaticValue[]
    | { [key: string]: StaticValue };
  const literal = (node: Node | null): StaticValue | undefined => {
    if (!node) return undefined;
    if (
      node.type === "StringLiteral" ||
      node.type === "NumericLiteral" ||
      node.type === "BooleanLiteral"
    )
      return node.value;
    if (node.type === "NullLiteral") return null;
    if (
      node.type === "UnaryExpression" &&
      (node.operator === "-" || node.operator === "+") &&
      node.argument.type === "NumericLiteral"
    ) {
      return node.operator === "-" ? -node.argument.value : node.argument.value;
    }
    if (node.type === "ArrayExpression") {
      const items = node.elements.map(literal);
      return items.every((item) => item !== undefined) ? (items as StaticValue[]) : undefined;
    }
    if (node.type === "ObjectExpression") {
      const object: Record<string, StaticValue> = Object.create(null);
      for (const property of node.properties) {
        if (property.type !== "ObjectProperty" || property.computed) return undefined;
        const key =
          property.key.type === "Identifier"
            ? property.key.name
            : property.key.type === "StringLiteral"
              ? property.key.value
              : null;
        const value = literal(property.value);
        if (key === null || key === "__proto__" || value === undefined) return undefined;
        object[key] = value;
      }
      return object;
    }
    return undefined;
  };
  const unsupportedTitle = /%(?![sidfjo#$])/.test(title.value);
  const rowValues: StaticValue[] = [];
  if (tagged) {
    const header = tagged.quasis
      .map((item) => item.value.cooked ?? item.value.raw)
      .join("")
      .trim()
      .replace(/ /g, "")
      .split("\n")[0]
      ?.split("|");
    if (
      !header?.length ||
      header.some(
        (key) => !/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(key) || key === "__proto__",
      ) ||
      tagged.expressions.length % header.length !== 0
    )
      return null;
    for (let i = 0; i < tagged.expressions.length; i += header.length) {
      const value: Record<string, StaticValue> = Object.create(null);
      for (const [offset, key] of header.entries()) {
        const expression = tagged.expressions[i + offset];
        const item = expression ? literal(expression) : undefined;
        if (item === undefined) return null;
        value[key] = item;
      }
      rowValues.push(value);
    }
  } else if (table?.type === "ArrayExpression") {
    for (const row of table.elements) {
      if (!row || row.type === "SpreadElement") return null;
      const value = literal(row);
      if (value === undefined) return null;
      rowValues.push(value);
    }
  }
  const identity = (value: StaticValue): unknown => {
    if (value === null) return ["null"];
    if (Array.isArray(value)) return ["array", value.map(identity)];
    if (typeof value === "object") {
      return ["object", Object.entries(value).map(([key, item]) => [key, identity(item)])];
    }
    if (typeof value === "number") {
      return ["number", Object.is(value, -0) ? "-0" : String(value)];
    }
    return [typeof value, value];
  };
  const spreadEach = method === "each" && rowValues.every(Array.isArray);
  const result: GeneratedRow[] = [];
  for (const [index, value] of rowValues.entries()) {
    const values = Array.isArray(value) ? value : [value];
    let position = 0;
    let missing = false;
    const name = title.value.replace(
      /%([sidfjo#$])|\$([\p{ID_Continue}.$]+)/gu,
      (match, token: string | undefined, path: string | undefined) => {
        if (path) {
          const keys = path.split(".");
          const first = keys.shift() as string;
          let entry: StaticValue | undefined = /^\d+$/.test(first)
            ? values[Number(first)]
            : value !== null && typeof value === "object" && !Array.isArray(value)
              ? value[first]
              : undefined;
          if (
            entry === undefined &&
            !/^\d+$/.test(first) &&
            (value === null || typeof value !== "object")
          )
            return match;
          for (const key of keys) {
            if (entry === null || typeof entry !== "object" || !Object.hasOwn(entry, key)) {
              entry = undefined;
              break;
            }
            entry = (entry as Record<string, StaticValue>)[key];
          }
          if (
            entry === undefined ||
            (entry !== null && typeof entry === "object") ||
            (typeof entry === "string" && entry.length > 40)
          ) {
            missing = true;
            return "";
          }
          return String(entry);
        }
        if (token === "#") return String(index);
        if (token === "$") return String(index + 1);
        const item = values[position++];
        if (
          item === undefined ||
          (item !== null && typeof item === "object") ||
          (token === "o" && typeof item === "string" && item.length > 38) ||
          (token === "f" && Object.is(item, -0))
        ) {
          missing = true;
          return "";
        }
        if (token === "j") return JSON.stringify(item);
        if (token === "o") return typeof item === "string" ? `'${item}'` : format("%o", item);
        return format(`%${token}`, item);
      },
    );
    result.push({
      title: unsupportedTitle || missing ? null : name,
      value: JSON.stringify(identity(spreadEach ? values : [value])),
      index,
    });
  }
  return result;
}

type Literal = string | number | bigint | boolean | null | undefined;

function looseLiteralEqual(left: Literal, right: Literal): boolean {
  if (typeof left === typeof right) return left === right;
  if (left == null || right == null) return left == null && right == null;
  if (typeof left === "boolean") return looseLiteralEqual(Number(left), right);
  if (typeof right === "boolean") return looseLiteralEqual(left, Number(right));
  if (typeof left === "number" && typeof right === "string") return left === Number(right);
  if (typeof left === "string" && typeof right === "number") return Number(left) === right;
  if (typeof left === "string" && typeof right === "bigint") return looseLiteralEqual(right, left);
  if (typeof left === "bigint" && typeof right === "string") {
    try {
      return left === BigInt(right);
    } catch {
      return false;
    }
  }
  if (typeof left === "number" && typeof right === "bigint") return looseLiteralEqual(right, left);
  if (typeof left === "bigint" && typeof right === "number")
    return Number.isInteger(right) && left === BigInt(right);
  return false;
}

function literalValue(node: Node): { value: Literal } | null {
  if (
    node.type === "BooleanLiteral" ||
    node.type === "NumericLiteral" ||
    node.type === "StringLiteral"
  )
    return { value: node.value };
  if (node.type === "NullLiteral") return { value: null };
  if (node.type === "BigIntLiteral") return { value: BigInt(node.value) };
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    const value = node.quasis[0]?.value.cooked;
    return value == null ? null : { value };
  }
  if (node.type === "UnaryExpression") {
    const argument = literalValue(node.argument);
    if (!argument) return null;
    if (node.operator === "!") return { value: !argument.value };
    if (node.operator === "void") return { value: undefined };
    if (node.operator === "-" && typeof argument.value === "number")
      return { value: -argument.value };
    if (node.operator === "-" && typeof argument.value === "bigint")
      return { value: -argument.value };
    if (node.operator === "+" && typeof argument.value === "number") return argument;
  }
  if (node.type === "BinaryExpression") {
    const left = literalValue(node.left);
    const right = literalValue(node.right);
    if (!left || !right) return null;
    if (node.operator === "===") return { value: left.value === right.value };
    if (node.operator === "!==") return { value: left.value !== right.value };
    if (node.operator === "==") return { value: looseLiteralEqual(left.value, right.value) };
    if (node.operator === "!=") return { value: !looseLiteralEqual(left.value, right.value) };
    const a = left.value === null ? 0 : left.value === undefined ? NaN : left.value;
    const b = right.value === null ? 0 : right.value === undefined ? NaN : right.value;
    if (node.operator === "<") return { value: a < b };
    if (node.operator === "<=") return { value: a <= b };
    if (node.operator === ">") return { value: a > b };
    if (node.operator === ">=") return { value: a >= b };
  }
  return null;
}

function literalTruthiness(node: Node): boolean | null {
  const result = literalValue(node);
  return result ? Boolean(result.value) : null;
}

function titleText(node: Node, text: (node: Node) => string): string {
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? text(node);
  }
  return text(node);
}

function measure(
  body: Node,
  context: string | null,
  parameters: readonly Node[],
  contextIndex: number,
  fileBindings: AssertionBindings,
  importedHelpers: ReadonlyMap<string, string>,
  localBindings: ReadonlyMap<string, LocalBinding[]>,
  pureHelpers: ReadonlySet<string>,
  functions: Map<string, Fn | null>,
  constants: Map<string, Node | null>,
  mutations: Map<string, TableMutation[]>,
  scopes: WeakMap<Node, Node>,
  tokens: ProofToken[],
  virtual = false,
  customAssertions = false,
  declarations: ReadonlyMap<string, number> = new Map(),
  errorClasses: ReadonlyMap<string, Extract<Node, { type: "ClassDeclaration" }>> = new Map(),
  mutable: ReadonlySet<string> = new Set(),
  dynamicScope = false,
  trustedExpect = false,
  completionBindings: ReadonlySet<string> = new Set(),
  vitestContext = false,
): Counts {
  const counts: Counts = {
    assertions: 0,
    strict: 0,
    loose: 0,
    unverified: new Set(),
    imports: new Map(),
    indirect: false,
    proofTokens: tokens.filter(
      (token) => token.start >= (body.start ?? Infinity) && token.end <= (body.end ?? -Infinity),
    ),
    proofBody: body,
    proofContext: null,
    lossContext: null,
    proofWrites: false,
    lossMatchers: [],
    lossSafe: trustedExpect,
    opaqueMatchers: [],
    matchers: [],
  };
  const canonical = (item: Node, expectation?: Node, omitThrowArgument = false) =>
    JSON.stringify(item, function (key, value) {
      if (key === "start" || key === "end" || SKIPPED_KEYS.has(key)) return undefined;
      if (typeof value === "bigint") return ["<bigint>", value.toString()];
      if (key === "arguments" && this === item && omitThrowArgument) return [];
      if (key === "arguments" && this === expectation && value.length === 2) return [value[0]];
      if (key === "callee" && this === expectation) {
        const modifier = memberPath(value)?.at(-1);
        return modifier === "soft" || modifier === "poll" ? `<expect>.${modifier}` : "<expect>";
      }
      return value;
    });
  const booleanAssertion = (
    target: Node,
    value: boolean,
    expectation: CallExpression | OptionalCallExpression,
  ) => {
    const modifier = memberPath(expectation.callee)?.at(-1);
    return JSON.stringify([
      "boolean assertion",
      canonical(target),
      value,
      modifier === "soft" || modifier === "poll" ? modifier : null,
    ]);
  };
  const parents = new WeakMap<Node, Node>();
  const recordParents = (node: Node) => {
    for (const child of children(node)) {
      parents.set(child, node);
      recordParents(child);
    }
  };
  recordParents(body);
  const assertionContext = (node: Node, knownSynchronous = false) => {
    const parts: string[] = [];
    const synchronous =
      knownSynchronous ||
      (!customAssertions &&
        node.type === "CallExpression" &&
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier" &&
        node.callee.object.type === "CallExpression" &&
        isExpectCall(node.callee.object, bindings) &&
        !["soft", "poll"].includes(memberPath(node.callee.object.callee)?.at(-1) ?? "") &&
        SYNCHRONOUS_MATCHERS.has(node.callee.property.name));
    let child = node;
    while (child !== body) {
      const parent = parents.get(child);
      if (!parent) break;
      if (
        parent.type !== "BlockStatement" &&
        !(synchronous && parent.type === "ExpressionStatement" && child === node)
      )
        parts.push(proofShape(parent, new Set([child])));
      child = parent;
    }
    return JSON.stringify(parts);
  };
  const assertionSignature = (node: Node, signature: string, knownSynchronous = false) =>
    JSON.stringify([signature, assertionContext(node, knownSynchronous)]);
  const literalMessage = (node: Node | undefined) =>
    node?.type === "StringLiteral" ||
    (node?.type === "TemplateLiteral" && node.expressions.length === 0);
  const expectArguments = (node: CallExpression | OptionalCallExpression) =>
    node.arguments.length === 1 ||
    (node.arguments.length === 2 && literalMessage(node.arguments[1]));
  const subjectText = (expectation: CallExpression): string | null => {
    const start = expectation.start;
    const end = expectation.end;
    const calleeEnd = expectation.callee.end;
    if (start == null || end == null || calleeEnd == null) return null;
    const parts = counts.proofTokens.filter((token) => token.start >= start && token.end <= end);
    const open = parts.findIndex((token) => token.start >= calleeEnd && token.text === "(");
    if (open < 0 || parts.at(-1)?.text !== ")") return null;
    const secondStart = expectation.arguments[1]?.start;
    let close =
      secondStart == null
        ? parts.length - 1
        : parts.findIndex((token) => token.start >= secondStart);
    if (close < 0) return null;
    if (parts[close - 1]?.text === ",") close--;
    return JSON.stringify(parts.slice(open + 1, close).map((token) => token.text));
  };
  const bindings: AssertionBindings = {
    expect: new Set(fileBindings.expect),
    assert: fileBindings.assert,
    nodeAssert: fileBindings.nodeAssert,
    assertFunctions: fileBindings.assertFunctions,
  };
  const parameter = parameters[contextIndex];
  if (context) bindings.expect.add(`${context}.expect`);
  const contextExpect = new Set<string>();
  const locallyRebound = (node: Node, name: string): boolean => {
    if (node.type === "VariableDeclarator" && parameterNames(node.id).includes(name)) return true;
    if (
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression") &&
      (("id" in node && node.id?.name === name) ||
        node.params.some((param) => parameterNames(param).includes(name)))
    )
      return true;
    if (node.type === "CatchClause" && node.param && parameterNames(node.param).includes(name))
      return true;
    return [...children(node)].some((child) => locallyRebound(child, name));
  };
  if (vitestContext && context && !mutable.has(context) && !locallyRebound(body, context)) {
    contextExpect.add(`${context}.expect`);
  }
  if (parameter?.type === "ObjectPattern") {
    for (const property of parameter.properties) {
      if (
        property.type === "ObjectProperty" &&
        property.key.type === "Identifier" &&
        property.key.name === "expect" &&
        property.value.type === "Identifier"
      ) {
        bindings.expect.add(property.value.name);
        if (
          vitestContext &&
          !mutable.has(property.value.name) &&
          !locallyRebound(body, property.value.name)
        )
          contextExpect.add(property.value.name);
      }
    }
  }
  counts.lossSafe ||= contextExpect.size > 0;
  const throwExpectation = (node: CallExpression | OptionalCallExpression) => {
    if (
      (node.callee.type !== "MemberExpression" &&
        node.callee.type !== "OptionalMemberExpression") ||
      node.callee.computed ||
      node.callee.property.type !== "Identifier" ||
      !THROW_MATCHERS.has(node.callee.property.name)
    )
      return null;
    if (node.arguments.length === 0) return "any" as const;
    if (node.arguments.length !== 1) return "unknown" as const;
    if (customAssertions || dynamicScope) return "unknown" as const;
    const argument = node.arguments[0];
    if (!argument) return "unknown" as const;
    if (
      argument.type === "Identifier" &&
      argument.name === "undefined" &&
      !declarations.has("undefined")
    )
      return "any" as const;
    const literal = literalValue(argument);
    if (literal && literal.value === undefined) return "any" as const;
    if (literal && typeof literal.value === "string" && literal.value.length > 0)
      return "specific" as const;
    if (argument.type === "RegExpLiteral" && /^[a-zA-Z0-9 _-]+$/.test(argument.pattern))
      return "specific" as const;
    const builtin = (name: string) =>
      BUILTIN_ERROR_CLASSES.has(name) &&
      !declarations.has(name) &&
      !mutable.has(name) &&
      !mutations.has(name) &&
      !["globalThis", "global", "window", "self"].some((root) => mutations.has(root));
    const knownClass = (name: string) => {
      const definition = errorClasses.get(name);
      return (
        definition !== undefined &&
        declarations.get(name) === 1 &&
        !mutations.has(name) &&
        !definition.decorators?.length &&
        (!definition.superClass ||
          (definition.superClass.type === "Identifier" && builtin(definition.superClass.name))) &&
        !definition.body.body.some(
          (member) =>
            member.type === "StaticBlock" ||
            ("static" in member && member.static && "computed" in member && member.computed),
        )
      );
    };
    if (
      argument.type === "Identifier" &&
      !mutable.has(argument.name) &&
      (builtin(argument.name) || knownClass(argument.name))
    )
      return "specific" as const;
    if (
      argument.type === "NewExpression" &&
      argument.callee.type === "Identifier" &&
      builtin(argument.callee.name) &&
      argument.arguments.every((value) => literalValue(value) !== null)
    )
      return "specific" as const;
    return "unknown" as const;
  };
  const active = new Set<Fn>();
  const terminalReturns = new WeakSet<Node>();
  const recordTerminalReturn = (functionBody: Node) => {
    if (functionBody.type !== "BlockStatement") return;
    const last = functionBody.body.at(-1);
    if (last?.type === "ReturnStatement") terminalReturns.add(last);
  };
  recordTerminalReturn(body);
  const shadowed = new Set(parameters.flatMap(parameterNames));
  const nearestBinding = (name: string, use: Node): LocalBinding | undefined =>
    (localBindings.get(name) ?? [])
      .filter(
        ({ scope }) =>
          scope.start != null &&
          scope.end != null &&
          use.start != null &&
          use.end != null &&
          scope.start <= use.start &&
          use.end <= scope.end,
      )
      .sort(
        (a, b) =>
          (a.scope.end ?? 0) - (a.scope.start ?? 0) - ((b.scope.end ?? 0) - (b.scope.start ?? 0)),
      )[0];
  const importedBinding = (name: string | undefined, use: Node): string | undefined => {
    if (!name || shadowed.has(name)) return undefined;
    const local = nearestBinding(name, use);
    if (!local) return importedHelpers.get(name);
    const { source, initializer } = local;
    const root = source?.[0];
    if (
      !source ||
      source.length > 2 ||
      !root ||
      shadowed.has(root) ||
      !initializer ||
      (initializer.end ?? Infinity) > (use.start ?? -Infinity)
    )
      return undefined;
    if (nearestBinding(root, initializer)) return undefined;
    const fn = functions.get(root);
    if (functions.has(root) && (!fn || inScope(fn, initializer, scopes))) return undefined;
    const binding = importedHelpers.get(root);
    return binding && source.length > 1 ? JSON.stringify([binding, source[1]]) : binding;
  };
  const primitive = (argument: Node): boolean =>
    argument.type === "StringLiteral" ||
    argument.type === "NumericLiteral" ||
    argument.type === "BooleanLiteral" ||
    argument.type === "BigIntLiteral" ||
    argument.type === "NullLiteral" ||
    (argument.type === "UnaryExpression" &&
      (argument.operator === "+" || argument.operator === "-") &&
      (argument.argument.type === "NumericLiteral" || argument.argument.type === "BigIntLiteral"));
  const containsObject = (argument: Node): boolean =>
    argument.type === "ObjectExpression" ||
    (argument.type === "ArrayExpression" &&
      argument.elements.some((item) => item !== null && containsObject(item)));
  const visitFunction = (fn: Fn) => {
    counts.indirect = true;
    if (active.has(fn)) {
      counts.unverified.add("recursive callback");
      return;
    }
    active.add(fn);
    recordTerminalReturn(fn.body);
    const added = fn.params.flatMap(parameterNames).filter((name) => !shadowed.has(name));
    for (const name of added) shadowed.add(name);
    visit(fn.body, fn);
    for (const name of added) shadowed.delete(name);
    active.delete(fn);
  };
  const visit = (node: Node, parent?: Node) => {
    if (
      node.type === "AssignmentExpression" ||
      node.type === "UpdateExpression" ||
      node.type === "WithStatement" ||
      (node.type === "CallExpression" &&
        node.callee.type === "Identifier" &&
        node.callee.name === "eval")
    )
      counts.proofWrites = true;
    if (
      node.type === "IfStatement" ||
      node.type === "ConditionalExpression" ||
      node.type === "LogicalExpression" ||
      node.type === "SwitchStatement" ||
      node.type === "TryStatement" ||
      node.type === "ForStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement" ||
      node.type === "WhileStatement" ||
      node.type === "DoWhileStatement" ||
      (node.type === "ReturnStatement" && !terminalReturns.has(node)) ||
      node.type === "ThrowStatement"
    )
      counts.indirect = true;
    if (
      virtual &&
      (node.type === "IfStatement" ||
        node.type === "ConditionalExpression" ||
        node.type === "LogicalExpression" ||
        node.type === "SwitchStatement" ||
        node.type === "TryStatement" ||
        node.type === "ForStatement" ||
        node.type === "ForOfStatement" ||
        node.type === "ForInStatement" ||
        node.type === "WhileStatement" ||
        node.type === "DoWhileStatement" ||
        (node.type === "ReturnStatement" && !terminalReturns.has(node)) ||
        node.type === "ThrowStatement")
    ) {
      counts.unverified.add("generated callback control flow");
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const throwState = throwExpectation(node);
      countCall(node, context, bindings, counts, throwState);
      if (active.size === 0 && isExpectCall(node, bindings) && !expectArguments(node))
        counts.unverified.add("assertion message or subject");
      if (
        active.size === 0 &&
        node.type === "CallExpression" &&
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier" &&
        node.callee.object.type === "CallExpression" &&
        node.callee.object.callee.type === "Identifier" &&
        node.callee.object.callee.name === "expect" &&
        bindings.expect.has("expect") &&
        !shadowed.has("expect") &&
        !constants.has("expect") &&
        !functions.has("expect") &&
        expectArguments(node.callee.object)
      ) {
        const target = node.callee.object.arguments[0];
        const expected = node.arguments[0] ? literalValue(node.arguments[0]) : null;
        if (target) {
          counts.matchers.push({
            target: canonical(target),
            signature: assertionSignature(
              node,
              node.callee.property.name === "toBe" &&
                node.arguments.length === 1 &&
                node.arguments[0]?.type === "BooleanLiteral"
                ? booleanAssertion(target, node.arguments[0].value, node.callee.object)
                : canonical(node, node.callee.object, throwState === "any"),
            ),
            context: assertionContext(node),
            subjectText: subjectText(node.callee.object),
            node,
            name: node.callee.property.name,
            arguments: node.arguments.length,
            expected:
              node.arguments[0] && (staticValue(node.arguments[0]) !== null || expected !== null)
                ? canonical(node.arguments[0])
                : null,
            primitive: expected !== null,
            objectExpected: node.arguments[0] ? containsObject(node.arguments[0]) : false,
            positiveInteger:
              expected !== null &&
              typeof expected.value === "number" &&
              Number.isSafeInteger(expected.value) &&
              expected.value > 0,
            defined:
              (expected !== null && expected.value !== undefined) ||
              node.arguments[0]?.type === "ObjectExpression" ||
              node.arguments[0]?.type === "ArrayExpression",
            truthy:
              expected !== null
                ? Boolean(expected.value)
                : node.arguments[0]?.type === "ObjectExpression" ||
                    node.arguments[0]?.type === "ArrayExpression"
                  ? true
                  : null,
            throwExpectation: throwState,
          });
        }
      }
      if (
        active.size === 0 &&
        (node.callee.type === "MemberExpression" || node.callee.type === "OptionalMemberExpression")
      ) {
        let root: Node = node.callee.object;
        while (root.type === "MemberExpression" || root.type === "OptionalMemberExpression")
          root = root.object;
        if (
          (root.type === "CallExpression" || root.type === "OptionalCallExpression") &&
          isExpectCall(root, bindings) &&
          expectArguments(root) &&
          (node.callee.object !== root ||
            root.callee.type !== "Identifier" ||
            root.callee.name !== "expect" ||
            node.callee.computed ||
            node.type === "OptionalCallExpression" ||
            node.callee.type === "OptionalMemberExpression")
        ) {
          const target = root.arguments[0];
          if (target) {
            const directBoolean =
              node.callee.object === root &&
              !node.callee.computed &&
              node.callee.property.type === "Identifier" &&
              node.callee.property.name === "toBe" &&
              node.arguments.length === 1 &&
              node.arguments[0]?.type === "BooleanLiteral";
            counts.opaqueMatchers.push({
              target: canonical(target),
              node,
              signature: assertionSignature(
                node,
                directBoolean && node.arguments[0]?.type === "BooleanLiteral"
                  ? booleanAssertion(target, node.arguments[0].value, root)
                  : canonical(node, root, throwState === "any"),
              ),
            });
          }
        }
      }
      const assertionPath = memberPath(node.callee);
      const assertionName = assertionPath?.join(".");
      if (
        active.size === 0 &&
        assertionName &&
        node.arguments[0] &&
        ([...bindings.assert].some(
          (name) => assertionName === name || assertionName.startsWith(`${name}.`),
        ) ||
          bindings.assertFunctions.has(assertionName) ||
          (context !== null &&
            assertionPath?.[0] === context &&
            CONTEXT_ASSERTIONS.has(assertionPath[1] ?? "")))
      ) {
        const method =
          bindings.assertFunctions.get(assertionName) ??
          (assertionPath?.length === 2 && bindings.nodeAssert.has(assertionPath[0] ?? "")
            ? assertionPath[1]
            : undefined);
        counts.opaqueMatchers.push({
          target: canonical(node.arguments[0]),
          node,
          signature: assertionSignature(
            node,
            method && ["strictEqual", "notStrictEqual"].includes(method)
              ? JSON.stringify(["node:assert", method, node.arguments.map((arg) => canonical(arg))])
              : canonical(node),
          ),
        });
      }
      const root = memberPath(node.callee)?.[0];
      if (root && root !== "expect" && (constants.has(root) || functions.has(root))) {
        counts.indirect = true;
      }
      const imported = importedBinding(root, node.callee);
      if (root && imported) counts.imports.set(root, imported);
      for (const argument of node.arguments) {
        const name = memberPath(argument)?.[0];
        const binding = importedBinding(name, argument);
        if (name && binding) counts.imports.set(name, binding);
      }
      if (
        root &&
        importedHelpers.has(root) &&
        !(
          node.callee.type === "Identifier" &&
          pureHelpers.has(root) &&
          !shadowed.has(root) &&
          node.arguments.every(primitive)
        )
      ) {
        counts.unverified.add(
          node === body ||
            parent?.type === "ExpressionStatement" ||
            parent?.type === "AwaitExpression"
            ? "imported assertion helper"
            : "imported value helper",
        );
      }
      if (node.callee.type === "Identifier") {
        const name = node.callee.name;
        if (functions.has(name) || constants.has(name)) {
          const helper = resolveValue(
            node.callee,
            functions,
            constants,
            new Set(),
            shadowed,
            scopes,
          );
          if (helper.kind === "function") visitFunction(helper.fn);
          else if (helper.kind === "unknown") counts.unverified.add("assertion helper");
        }
      }
      if (
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier" &&
        CALLBACK_METHODS.has(node.callee.property.name)
      ) {
        const receiver =
          node.callee.object.type === "Identifier" && shadowed.has(node.callee.object.name)
            ? { rows: null, signature: null }
            : tableRows(
                node.callee.object,
                constants,
                mutations,
                node.start ?? 0,
                shadowed,
                new Set(),
                scopes,
              );
        const argument = node.arguments[0];
        if (receiver.rows === null) counts.unverified.add("array callback receiver");
        if (receiver.rows !== 0 && argument) {
          const callback: ResolvedValue =
            argument.type === "Identifier" && shadowed.has(argument.name)
              ? { kind: "unknown" }
              : resolveValue(argument, functions, constants, new Set(), shadowed, scopes);
          if (callback.kind === "function" && receiver.rows !== null) {
            visitFunction(callback.fn);
          } else if (callback.kind !== "function") {
            counts.unverified.add("array callback");
          }
        }
      }
      if (
        node.callee.type === "ArrowFunctionExpression" ||
        node.callee.type === "FunctionExpression"
      ) {
        visitFunction(node.callee);
      }
    } else if (
      (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") &&
      node.property.type === "Identifier" &&
      CHAI_TERMINALS.has(node.property.name) &&
      isExpectChain(node.object, bindings)
    ) {
      counts.assertions++;
      let root: Node = node.object;
      while (root.type === "MemberExpression" || root.type === "OptionalMemberExpression")
        root = root.object;
      if (
        (root.type === "CallExpression" || root.type === "OptionalCallExpression") &&
        expectArguments(root) &&
        root.arguments[0]
      ) {
        const be = node.object;
        const to =
          be.type === "MemberExpression" &&
          !be.computed &&
          be.property.type === "Identifier" &&
          be.property.name === "be"
            ? be.object
            : null;
        const exactBoolean =
          (node.property.name === "true" || node.property.name === "false") &&
          to?.type === "MemberExpression" &&
          !to.computed &&
          to.property.type === "Identifier" &&
          to.property.name === "to" &&
          to.object === root;
        counts.opaqueMatchers.push({
          target: canonical(root.arguments[0]),
          node,
          chaiBoolean: exactBoolean,
          signature: assertionSignature(
            node,
            exactBoolean
              ? booleanAssertion(root.arguments[0], node.property.name === "true", root)
              : canonical(node, root),
            exactBoolean,
          ),
        });
      }
    }
    if (
      node !== body &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression")
    )
      return;
    for (const child of children(node)) visit(child, node);
  };
  visit(body);
  const completionCallbacks = new Set<Node>();
  const collectLossMatchers = (node: Node, parent?: Node) => {
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "ObjectMethod" ||
      node.type === "ClassMethod" ||
      node.type === "ClassPrivateMethod"
    ) {
      if (!completionCallbacks.has(node)) {
        counts.lossSafe = false;
        return;
      }
    }
    if (node.type === "CallExpression") {
      const callback = node.arguments[0];
      if (
        node.callee.type === "Identifier" &&
        completionBindings.has(node.callee.name) &&
        (node === body ||
          (parent?.type === "ExpressionStatement" && parents.get(parent) === body)) &&
        node.arguments.length === 1 &&
        (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression") &&
        !callback.async &&
        !("generator" in callback && callback.generator) &&
        callback.params.length === 0
      ) {
        completionCallbacks.add(callback);
      }
      if (
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier" &&
        LOSS_MATCHERS.has(node.callee.property.name)
      ) {
        let target: Node = node.callee.object;
        if (
          target.type === "MemberExpression" &&
          !target.computed &&
          target.property.type === "Identifier" &&
          target.property.name === "not"
        )
          target = target.object;
        if (
          target.type === "CallExpression" &&
          bindings.expect.has(memberPath(target.callee)?.join(".") ?? "") &&
          ((target.callee.type === "Identifier" &&
            target.callee.name === "expect" &&
            trustedExpect &&
            !shadowed.has("expect")) ||
            contextExpect.has(memberPath(target.callee)?.join(".") ?? "")) &&
          expectArguments(target)
        ) {
          if (parent?.type === "ExpressionStatement" && parent.expression === node)
            counts.lossMatchers.push(parent);
          else if (
            node === body ||
            (parent?.type === "ArrowFunctionExpression" &&
              parent.body === node &&
              completionCallbacks.has(parent))
          )
            counts.lossMatchers.push(node);
        }
      }
    }
    for (const child of children(node)) collectLossMatchers(child, node);
  };
  collectLossMatchers(body);
  return counts;
}

function countCall(
  call: CallExpression | OptionalCallExpression,
  context: string | null,
  bindings: AssertionBindings,
  counts: Counts,
  throwExpectation: "any" | "specific" | "unknown" | null,
) {
  const path = memberPath(call.callee);
  const fullPath = path?.join(".");
  if (
    fullPath &&
    ([...bindings.assert].some((name) => fullPath === name || fullPath.startsWith(`${name}.`)) ||
      bindings.assertFunctions.has(fullPath))
  )
    counts.assertions++;
  else if (context !== null && path?.[0] === context && CONTEXT_ASSERTIONS.has(path[1] ?? "")) {
    counts.assertions++;
  } else if (
    path &&
    (path.at(-1) === "anything" || path.at(-1) === "any") &&
    bindings.expect.has(path.slice(0, -1).join("."))
  ) {
    counts.loose++;
  }

  const { callee } = call;
  if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") return;
  if (callee.property.type !== "Identifier" || !isExpectChain(callee.object, bindings)) return;
  counts.assertions++;
  const matcher = callee.property.name;
  const throws = THROW_MATCHERS.has(matcher);
  if (STRICT_MATCHERS.has(matcher) || (throws && throwExpectation !== "any")) counts.strict++;
  else if (LOOSE_MATCHERS.has(matcher) || throws) counts.loose++;
}

function isExpectCall(node: Node, bindings: AssertionBindings): boolean {
  if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return false;
  const path = memberPath(node.callee);
  if (!path) return false;
  if (bindings.expect.has(path.join("."))) return true;
  return (
    (path.at(-1) === "soft" || path.at(-1) === "poll") &&
    bindings.expect.has(path.slice(0, -1).join("."))
  );
}

function isExpectChain(node: Node, bindings: AssertionBindings): boolean {
  let current = node;
  while (current.type === "MemberExpression" || current.type === "OptionalMemberExpression") {
    current = current.object;
  }
  return isExpectCall(current, bindings);
}

function memberPath(node: Node): string[] | undefined {
  const names: string[] = [];
  let current = node;
  while (current.type === "MemberExpression" || current.type === "OptionalMemberExpression") {
    if (current.computed && current.property.type === "StringLiteral") {
      names.unshift(current.property.value);
    } else if (!current.computed && current.property.type === "Identifier") {
      names.unshift(current.property.name);
    } else return undefined;
    current = current.object;
  }
  if (current.type !== "Identifier") return undefined;
  names.unshift(current.name);
  return names;
}

function* children(node: Node): Generator<Node> {
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key) || value === null || typeof value !== "object") continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as { type?: unknown }).type === "string"
      ) {
        yield item as Node;
      }
    }
  }
}
