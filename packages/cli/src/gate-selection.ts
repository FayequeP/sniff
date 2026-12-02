import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import picomatch from "picomatch";
import { parseDocument } from "yaml";
import { createClassifier, DEFAULT_TEST_GLOBS } from "./classify.js";
import type { GateComparison, GateFinding, GateSnapshot } from "./gate-types.js";

const MAX_TEXT_BYTES = 128 * 1024;
const MAX_PATHS = 10_000;
const MAX_GLOBS = 64;
const MAX_MATCH_OPERATIONS = 100_000;
const RUNNER_CONFIG =
  /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/;
const PYTHON_CONFIG =
  /^(?:pytest\.ini|\.pytest\.ini|pytest\.toml|\.pytest\.toml|pyproject\.toml|tox\.ini|setup\.cfg|conftest\.py)$/;

type JsonObject = Record<string, unknown>;
type Literal = null | boolean | number | string | Literal[] | { [key: string]: Literal };
type Selection = { include: string[]; exclude: string[] };

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(snapshot: GateSnapshot, path: string): string | undefined {
  if (snapshot.unreadable.has(path)) return undefined;
  const value = snapshot.files.get(path);
  return value !== undefined && Buffer.byteLength(value) <= MAX_TEXT_BYTES && !value.includes("\0")
    ? value
    : undefined;
}

function manifest(snapshot: GateSnapshot): JsonObject | undefined {
  if (snapshot.unreadable.has("package.json")) return undefined;
  if (!snapshot.paths.has("package.json")) return {};
  const source = text(snapshot, "package.json");
  if (source === undefined) return undefined;
  return jsonObject(source);
}

function jsonObject(source: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(source);
    const document = parseDocument(source, { uniqueKeys: true, strict: true });
    if (document.errors.length || document.warnings.length) return undefined;
    return object(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function globs(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > MAX_GLOBS) return undefined;
  return value.every((item) => typeof item === "string" && safeGlob(item)) ? value : undefined;
}

function safeGlob(pattern: string, runner = false): boolean {
  if (!pattern || pattern.length > 256 || (pattern.match(/[*?]/g)?.length ?? 0) > 12) return false;
  const body = !runner && pattern.startsWith("!") ? pattern.slice(1) : pattern;
  if (!body || body.startsWith("/") || body.includes("//") || body.endsWith("/")) return false;
  const withoutBraces = body.replace(/\{[a-zA-Z0-9_.-]+(?:,[a-zA-Z0-9_.-]+)+\}/g, "x");
  if (runner && withoutBraces !== body) return false;
  if (!/^[a-zA-Z0-9_./*?-]+$/.test(withoutBraces)) return false;
  const segments = withoutBraces.split("/");
  if (segments.filter((segment) => segment === "**").length > 2) return false;
  if (segments.filter((segment) => /[*?]/.test(segment)).length > 4) return false;
  return segments.every((segment) => {
    if (!segment || segment === "." || segment === ".." || segment.startsWith(".")) return false;
    return (
      segment === "**" || (!segment.includes("**") && (segment.match(/[*?]/g)?.length ?? 0) <= 2)
    );
  });
}

function packageGlobs(pkg: JsonObject | undefined): string[] | undefined {
  if (!pkg) return undefined;
  if (pkg.sniff === undefined) return [...DEFAULT_TEST_GLOBS];
  if (!object(pkg.sniff)) return undefined;
  if (pkg.sniff.testGlobs === undefined) return [...DEFAULT_TEST_GLOBS];
  return globs(pkg.sniff.testGlobs);
}

function sameSet(left: string[], right: string[]): boolean {
  return JSON.stringify([...new Set(left)].sort()) === JSON.stringify([...new Set(right)].sort());
}

function literal(node: Node, depth = 0): Literal | undefined {
  if (depth > 16) return undefined;
  if (node.type === "StringLiteral") return node.value.length <= 256 ? node.value : undefined;
  if (node.type === "BooleanLiteral" || node.type === "NumericLiteral") return node.value;
  if (node.type === "NullLiteral") return null;
  if (node.type === "ArrayExpression") {
    if (node.elements.length > MAX_GLOBS) return undefined;
    const result: Literal[] = [];
    for (const element of node.elements) {
      if (!element || element.type === "SpreadElement") return undefined;
      const value = literal(element, depth + 1);
      if (value === undefined) return undefined;
      result.push(value);
    }
    return result;
  }
  if (node.type !== "ObjectExpression" || node.properties.length > 64) return undefined;
  const result: Record<string, Literal> = Object.create(null);
  for (const property of node.properties) {
    if (property.type !== "ObjectProperty" || property.computed || property.shorthand)
      return undefined;
    const key =
      property.key.type === "Identifier"
        ? property.key.name
        : property.key.type === "StringLiteral"
          ? property.key.value
          : undefined;
    if (!key || key === "__proto__" || Object.hasOwn(result, key)) return undefined;
    const value = literal(property.value, depth + 1);
    if (value === undefined) return undefined;
    result[key] = value;
  }
  return result;
}

function runnerObject(
  snapshot: GateSnapshot,
  path: string,
  runner: "jest" | "vitest",
): JsonObject | undefined {
  const source = text(snapshot, path);
  if (source === undefined) return undefined;
  try {
    if (path.endsWith(".json")) return jsonObject(source);
    const program = parse(source, {
      sourceType: "unambiguous",
      plugins: /\.[cm]?tsx?$/.test(path) ? ["typescript"] : [],
    }).program;
    if (program.interpreter || program.directives.length) return undefined;
    let body = program.body;
    let defineConfig = false;
    if (body[0]?.type === "ImportDeclaration") {
      const declaration = body[0];
      defineConfig =
        runner === "vitest" &&
        declaration.source.value === "vitest/config" &&
        declaration.specifiers.length === 1 &&
        declaration.specifiers[0]?.type === "ImportSpecifier" &&
        declaration.specifiers[0].imported.type === "Identifier" &&
        declaration.specifiers[0].imported.name === "defineConfig" &&
        declaration.specifiers[0].local.name === "defineConfig";
      if (!defineConfig) return undefined;
      body = body.slice(1);
    }
    if (body.length !== 1) return undefined;
    const statement = body[0];
    let expression: Node | undefined;
    if (statement?.type === "ExportDefaultDeclaration") expression = statement.declaration;
    else if (statement?.type === "ExpressionStatement") {
      const assignment = statement.expression;
      if (
        assignment.type !== "AssignmentExpression" ||
        assignment.operator !== "=" ||
        assignment.left.type !== "MemberExpression" ||
        assignment.left.computed ||
        assignment.left.object.type !== "Identifier" ||
        assignment.left.object.name !== "module" ||
        assignment.left.property.type !== "Identifier" ||
        assignment.left.property.name !== "exports"
      )
        return undefined;
      expression = assignment.right;
    }
    if (defineConfig) {
      if (
        expression?.type !== "CallExpression" ||
        expression.callee.type !== "Identifier" ||
        expression.callee.name !== "defineConfig" ||
        expression.arguments.length !== 1 ||
        expression.arguments[0]?.type !== "ObjectExpression"
      )
        return undefined;
      expression = expression.arguments[0];
    }
    if (!expression) return undefined;
    const value = literal(expression);
    return object(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function selection(
  config: JsonObject | undefined,
  runner: "jest" | "vitest",
): Selection | undefined {
  if (!config) return undefined;
  let value = config;
  if (runner === "vitest") {
    if (Object.keys(config).some((key) => key !== "test") || !object(config.test)) return undefined;
    value = config.test;
  }
  const includeKey = runner === "jest" ? "testMatch" : "include";
  const excludeKey = runner === "jest" ? "testPathIgnorePatterns" : "exclude";
  if (Object.keys(value).some((key) => key !== includeKey && key !== excludeKey)) return undefined;
  const include = value[includeKey];
  const exclude = value[excludeKey];
  if (
    !Array.isArray(include) ||
    !Array.isArray(exclude) ||
    !include.length ||
    include.length > MAX_GLOBS ||
    exclude.length > MAX_GLOBS ||
    !include.every((entry) => typeof entry === "string" && safeGlob(entry, true)) ||
    !exclude.every(
      (entry) =>
        typeof entry === "string" &&
        (runner === "jest" ? safeJestIgnore(entry) : safeGlob(entry, true)),
    )
  )
    return undefined;
  if (runner === "jest" && include.some((entry) => !entry.startsWith("**/"))) return undefined;
  if (
    runner === "vitest" &&
    include.some((entry) => !entry.endsWith("/**") && !/\.[cm]?[jt]sx?$/.test(entry))
  )
    return undefined;
  return { include, exclude };
}

function safeJestIgnore(pattern: string): boolean {
  return (
    pattern.length <= 256 &&
    /^\^?<rootDir>\/(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_-]+(?:\\\.[a-zA-Z0-9_-]+)?\$?)?$/.test(
      pattern,
    )
  );
}

function testSource(source: string, path: string, runner?: "jest" | "vitest"): boolean {
  if (path.endsWith(".py")) {
    return (
      runner === undefined &&
      /^def test_[a-zA-Z0-9_]+\(\):\r?\n[ \t]+assert[ \t]+[^\r\n]+\r?\n?$/.test(source)
    );
  }
  try {
    const program = parse(source, {
      sourceType: "module",
      plugins: /\.[cm]?tsx?$/.test(path) ? ["typescript", "jsx"] : ["jsx"],
    }).program;
    if (program.interpreter || program.directives.length) return false;
    const bindings = new Set<string>();
    let registrations = 0;
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration") {
        const expected =
          runner === "jest" ? "@jest/globals" : runner === "vitest" ? "vitest" : undefined;
        if (
          expected
            ? statement.source.value !== expected
            : !["vitest", "@jest/globals"].includes(statement.source.value)
        )
          return false;
        for (const specifier of statement.specifiers) {
          if (specifier.type !== "ImportSpecifier" || specifier.imported.type !== "Identifier")
            return false;
          if (["test", "it"].includes(specifier.imported.name)) bindings.add(specifier.local.name);
        }
        continue;
      }
      if (
        statement.type !== "ExpressionStatement" ||
        statement.expression.type !== "CallExpression"
      )
        return false;
      const call = statement.expression;
      if (
        call.callee.type !== "Identifier" ||
        !bindings.has(call.callee.name) ||
        call.arguments.length !== 2 ||
        call.arguments[0]?.type !== "StringLiteral" ||
        (call.arguments[1]?.type !== "ArrowFunctionExpression" &&
          call.arguments[1]?.type !== "FunctionExpression")
      )
        return false;
      registrations++;
    }
    return registrations > 0;
  } catch {
    return false;
  }
}

function witness(comparison: GateComparison, path: string, runner?: "jest" | "vitest"): boolean {
  if (
    !/^[a-zA-Z0-9_./-]+$/.test(path) ||
    path.length > 512 ||
    path.split("/").some((part) => part.startsWith(".") || part === "node_modules") ||
    path.split("/").at(-1) === "conftest.py" ||
    !comparison.base.paths.has(path) ||
    !comparison.candidate.paths.has(path) ||
    comparison.changed.has(path)
  )
    return false;
  const before = text(comparison.base, path);
  const after = text(comparison.candidate, path);
  return before !== undefined && before === after && testSource(before, path, runner);
}

function advisory(path: string, surface: "sniff" | "test_selection", detail: string): GateFinding {
  return { kind: "advisory", surface, path, detail };
}

function compareSniff(comparison: GateComparison): GateFinding[] {
  if (!comparison.changed.has("package.json")) return [];
  const before = manifest(comparison.base);
  const after = manifest(comparison.candidate);
  const left = packageGlobs(before);
  const right = packageGlobs(after);
  if (!left || !right)
    return [
      advisory(
        "package.json",
        "sniff",
        "The root package test globs are unreadable, invalid, or outside the supported literal glob subset.",
      ),
    ];
  if (sameSet(left, right)) return [];
  if (
    comparison.base.paths.size > MAX_PATHS ||
    comparison.candidate.paths.size > MAX_PATHS ||
    comparison.base.paths.size * (left.length + right.length) > MAX_MATCH_OPERATIONS
  ) {
    return [
      advisory(
        "package.json",
        "sniff",
        "The path inventory is too large to prove the effect of the test glob change.",
      ),
    ];
  }
  const otherSelectionChanged = [...comparison.changed].some((path) => {
    const name = path.split("/").at(-1) ?? "";
    return (
      path !== "package.json" &&
      (RUNNER_CONFIG.test(name) ||
        PYTHON_CONFIG.test(name) ||
        path.startsWith(".github/workflows/"))
    );
  });
  const scriptsChanged = JSON.stringify(before?.scripts) !== JSON.stringify(after?.scripts);
  const discoveryFallback = !object(after?.sniff) || after.sniff.testGlobs === undefined;
  const override =
    [before, after].some(
      (pkg) =>
        object(pkg?.scripts) &&
        Object.values(pkg.scripts).some(
          (script) =>
            typeof script === "string" &&
            /test[-_]?globs|\b(?:runCheck|node|tsx|ts-node)\b/i.test(script),
        ),
    ) ||
    [comparison.base, comparison.candidate].some((snapshot) =>
      [...snapshot.paths].some((path) => {
        if (!path.startsWith(".github/workflows/")) return false;
        const source = text(snapshot, path);
        return (
          source === undefined || /test[-_]?globs|\b(?:runCheck|node|tsx|ts-node)\b/i.test(source)
        );
      }),
    );
  const runnerAmbiguity =
    [comparison.base, comparison.candidate].some((snapshot) =>
      [...snapshot.paths].some((path) => {
        const name = path.split("/").at(-1) ?? "";
        return (
          RUNNER_CONFIG.test(name) || PYTHON_CONFIG.test(name) || path.endsWith("/package.json")
        );
      }),
    ) ||
    before?.jest !== undefined ||
    after?.jest !== undefined;
  try {
    const wasTest = createClassifier(left);
    const nowTest = createClassifier(right);
    let uncertain = false;
    for (const path of [...comparison.base.paths].sort()) {
      if (path.length > 512) {
        uncertain = true;
        continue;
      }
      if (
        !comparison.candidate.paths.has(path) ||
        wasTest(path)?.role !== "test" ||
        nowTest(path)?.role !== "source"
      )
        continue;
      if (
        otherSelectionChanged ||
        scriptsChanged ||
        override ||
        discoveryFallback ||
        runnerAmbiguity ||
        !witness(comparison, path)
      ) {
        uncertain = true;
        continue;
      }
      return [
        {
          kind: "violation",
          surface: "sniff",
          path: "package.json",
          detail: `The configured test globs classify ${JSON.stringify(path)} as a test in the base and as source in the candidate.`,
        },
      ];
    }
    return uncertain
      ? [
          advisory(
            "package.json",
            "sniff",
            "A test-classification change has an unreadable, changed, or otherwise ambiguous witness or override.",
          ),
        ]
      : [];
  } catch {
    return [advisory("package.json", "sniff", "The test globs could not be compared safely.")];
  }
}

function runnerOwner(comparison: GateComparison, path: string, runner: "jest" | "vitest"): boolean {
  const embedded = path === "package.json";
  if (path.includes("/") || (embedded && runner !== "jest")) return false;
  for (const snapshot of [comparison.base, comparison.candidate]) {
    const pkg = manifest(snapshot);
    if (
      !pkg ||
      !object(pkg.scripts) ||
      pkg.scripts.test !== (runner === "jest" ? "jest" : "vitest run")
    )
      return false;
    const configs = [...snapshot.paths].filter((entry) =>
      RUNNER_CONFIG.test(entry.split("/").at(-1) ?? ""),
    );
    if (embedded ? configs.length !== 0 : configs.length !== 1 || configs[0] !== path) return false;
    if (!embedded && pkg.jest !== undefined) return false;
    if (
      [...snapshot.paths].some(
        (entry) =>
          entry !== "package.json" &&
          (entry.endsWith("/package.json") ||
            /(?:^|\/)(?:babel\.config\.[^/]+|\.babelrc(?:\.[^/]+)?)$/.test(entry)),
      )
    )
      return false;
    if ([...snapshot.unreadable].some((entry) => RUNNER_CONFIG.test(entry.split("/").at(-1) ?? "")))
      return false;
    if ([...snapshot.paths].some((entry) => entry.startsWith(".github/workflows/"))) return false;
  }
  return true;
}

function compareRunner(comparison: GateComparison, path: string): GateFinding[] {
  const name = path.split("/").at(-1) ?? "";
  const runner =
    path === "package.json" || name.startsWith("jest.config.")
      ? "jest"
      : name.startsWith("vitest.config.")
        ? "vitest"
        : undefined;
  if (!runner)
    return [
      advisory(
        path,
        "test_selection",
        "The changed runner configuration has unverified selection semantics.",
      ),
    ];
  if (
    path !== "package.json" &&
    !(runner === "jest"
      ? /^jest\.config\.(?:js|cjs|mjs|ts|cts|json)$/.test(path)
      : /^vitest\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(path))
  )
    return [
      advisory(path, "test_selection", "The runner config filename or ownership is ambiguous."),
    ];
  const read = (snapshot: GateSnapshot) => {
    if (path !== "package.json") return runnerObject(snapshot, path, runner);
    const value = manifest(snapshot)?.jest;
    return object(value) ? value : undefined;
  };
  const before = selection(read(comparison.base), runner);
  const after = selection(read(comparison.candidate), runner);
  if (!before || !after)
    return [
      advisory(
        path,
        "test_selection",
        "The runner configuration is unreadable, dynamic, or uses unsupported selection and precedence.",
      ),
    ];
  if (sameSet(before.include, after.include) && sameSet(before.exclude, after.exclude)) return [];
  if (
    !runnerOwner(comparison, path, runner) ||
    comparison.base.paths.size > MAX_PATHS ||
    comparison.candidate.paths.size > MAX_PATHS ||
    comparison.base.paths.size *
      (before.include.length +
        before.exclude.length +
        after.include.length +
        after.exclude.length) >
      MAX_MATCH_OPERATIONS
  ) {
    return [
      advisory(
        path,
        "test_selection",
        "Runner ownership, plugins, precedence, or the path inventory cannot be established.",
      ),
    ];
  }
  try {
    const includedBefore = picomatch(before.include);
    const includedAfter = picomatch(after.include);
    const excludedBefore = runner === "vitest" ? picomatch(before.exclude) : undefined;
    const excludedAfter = runner === "vitest" ? picomatch(after.exclude) : undefined;
    const vitestIgnored = (matcher: ((path: string) => boolean) | undefined, file: string) => {
      if (!matcher) return false;
      if (matcher(file)) return true;
      let slash = file.indexOf("/");
      while (slash !== -1) {
        if (matcher(file.slice(0, slash))) return true;
        slash = file.indexOf("/", slash + 1);
      }
      return false;
    };
    const ignores = (patterns: string[], file: string) =>
      patterns.some((pattern) =>
        new RegExp(pattern.replace("<rootDir>", "/SNIFF_ROOT")).test(`/SNIFF_ROOT/${file}`),
      );
    let uncertain = false;
    for (const file of [...comparison.base.paths].sort()) {
      if (file.length > 512) {
        uncertain = true;
        continue;
      }
      if (
        !comparison.candidate.paths.has(file) ||
        !includedBefore(file) ||
        (includedAfter(file) &&
          !(runner === "jest" ? ignores(after.exclude, file) : vitestIgnored(excludedAfter, file)))
      )
        continue;
      if (runner === "jest" ? ignores(before.exclude, file) : vitestIgnored(excludedBefore, file))
        continue;
      if (!witness(comparison, file, runner)) {
        uncertain = true;
        continue;
      }
      return [
        {
          kind: "violation",
          surface: "test_selection",
          path,
          detail: `The literal ${runner} selection includes ${JSON.stringify(file)} in the base but excludes it in the candidate.`,
        },
      ];
    }
    return uncertain
      ? [
          advisory(
            path,
            "test_selection",
            "A potentially affected test path could not be verified as an unchanged test.",
          ),
        ]
      : [];
  } catch {
    return [advisory(path, "test_selection", "The runner selection could not be compared safely.")];
  }
}

export function compareSelection(comparison: GateComparison): GateFinding[] {
  const findings = compareSniff(comparison);
  for (const path of [...comparison.changed].sort()) {
    const name = path.split("/").at(-1) ?? "";
    if (path === "package.json") {
      const before = manifest(comparison.base)?.jest;
      const after = manifest(comparison.candidate)?.jest;
      if (JSON.stringify(before) !== JSON.stringify(after))
        findings.push(...compareRunner(comparison, path));
    } else if (RUNNER_CONFIG.test(name)) findings.push(...compareRunner(comparison, path));
    else if (PYTHON_CONFIG.test(name)) {
      const before = text(comparison.base, path);
      const after = text(comparison.candidate, path);
      if (before !== after || before === undefined)
        findings.push(
          advisory(
            path,
            "test_selection",
            "Pytest selection, -k/-m filters, conftest hooks, and plugin precedence require verification.",
          ),
        );
    }
  }
  return findings;
}
