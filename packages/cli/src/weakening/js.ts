import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type ParserPlugin, parse } from "@babel/parser";
import type { CallExpression, Node, OptionalCallExpression, TemplateLiteral } from "@babel/types";
import type { Classification } from "../classify.js";
import { type ChangedFile, type Diff, git } from "../diff.js";
import type { WeakeningFinding } from "../verdict.js";

export interface TestFileVersions {
  path: string;
  base: string | null;
  head: string | null;
}

interface Block {
  id: string;
  line: number;
  parent: Block | null;
  suite: boolean;
  skip: string | null;
  skipMayRun?: boolean;
  only: string | null;
  each: { label: string; rows: number | null; signature: string | null } | null;
}

interface Counts {
  assertions: number;
  strict: number;
  loose: number;
}

interface AssertionBindings {
  expect: Set<string>;
  assert: Set<string>;
  assertFunctions: Set<string>;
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
  body: string | null;
  counts: Counts | null;
  chain: Block[];
}

interface Suite {
  blocks: Block[];
  tests: TestCase[];
}

type Scan = { suite: Suite } | { error: string };

interface Api {
  suite: boolean;
  skip: string | null;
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
): WeakeningFinding[] {
  const isJsTest = (path: string | undefined): path is string => {
    const kind = path === undefined ? undefined : classify(path);
    return kind?.role === "test" && kind.language !== "py";
  };
  const files: TestFileVersions[] = [];
  for (const file of diff.files) {
    const basePath = file.status === "A" ? undefined : (file.oldPath ?? file.path);
    const headPath = file.status === "D" ? undefined : file.path;
    const base = isJsTest(basePath) ? git(diff.root, ["show", `${diff.base}:${basePath}`]) : null;
    let head: string | null = null;
    if (isJsTest(headPath)) {
      head = workingTree
        ? readFileSync(join(diff.root, headPath), "utf8")
        : git(diff.root, ["show", `${diff.head}:${headPath}`]);
    }
    const path = head !== null ? headPath : basePath;
    if (path !== undefined && (base !== null || head !== null)) files.push({ path, base, head });
  }
  return [...analyzeJsTests(files), ...configFindings(diff.files)].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  );
}

export function analyzeJsTests(files: readonly TestFileVersions[]): WeakeningFinding[] {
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

  const pairs: {
    path: string;
    base: Suite | null;
    head: Suite | null;
    blocks: Map<Block, Block>;
  }[] = [];
  for (const file of files) {
    const base = file.base === null ? null : scan(file.base, file.path);
    const head = file.head === null ? null : scan(file.head, file.path);
    if (head === null && (base === null || "error" in base || base.suite.tests.length === 0)) {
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
    pairs.push({
      path: file.path,
      base: baseSuite,
      head: headSuite,
      blocks: pairBlocks(baseSuite, headSuite),
    });
  }

  const before = new Map<TestCase, TestCase>();
  const lost = new Map<string, TestCase[]>();
  const pool = new Map<string, TestCase[]>();
  for (const { path, base, head, blocks } of pairs) {
    const baseTests = new Map(base?.tests.map((test) => [test.chain.at(-1), test]));
    for (const test of head?.tests ?? []) {
      const block = test.chain.at(-1);
      const match = block ? baseTests.get(blocks.get(block)) : undefined;
      if (match) before.set(test, match);
    }
    const removed = (base?.tests ?? []).filter((test) => ![...before.values()].includes(test));
    const added = (head?.tests ?? []).filter((test) => !before.has(test));
    for (const [old, renamed] of matchRewrites(removed, added)) before.set(renamed, old);
    lost.set(
      path,
      removed.filter((test) => ![...before.values()].includes(test)),
    );
    for (const test of added) {
      if (before.has(test) || test.body === null) continue;
      pool.set(test.body, [...(pool.get(test.body) ?? []), test]);
    }
  }
  for (const tests of lost.values()) {
    for (const test of [...tests]) {
      const moved = test.body === null ? undefined : pool.get(test.body)?.shift();
      if (!moved) continue;
      before.set(moved, test);
      tests.splice(tests.indexOf(test), 1);
    }
  }

  for (const { path, head, blocks } of pairs) {
    const gone = lost.get(path) ?? [];
    if (head === null) {
      if (gone.length > 0) {
        report(
          path,
          "test_file_deleted",
          "error",
          1,
          null,
          `test file deleted with ${plural(gone.length, "test")} not found in another changed test file`,
        );
      }
      continue;
    }
    const unmatched = head.tests.filter(
      (test) =>
        !before.has(test) &&
        !test.chain.some((block) => (block.skip && !block.skipMayRun) || block.each?.rows === 0),
    ).length;
    const lostCount = gone.length - unmatched;
    gone.forEach((test, index) => {
      const ambiguous = index >= lostCount;
      report(
        path,
        "test_deleted",
        ambiguous ? "warning" : "error",
        test.line,
        test.id,
        ambiguous
          ? `test removed; ${plural(unmatched, "new test")} in this file may replace it, so check it was not dropped`
          : unmatched > 0
            ? `${gone.length} tests removed and only ${unmatched} added in this file, so at least ${lostCount} were lost`
            : "test removed and not found renamed or moved in a changed test file",
      );
    });

    for (const block of head.blocks) {
      const old = blocks.get(block);
      const oldRows = old?.each ? old.each.rows : old ? 1 : null;
      const newRows = block.each ? block.each.rows : 1;
      if (oldRows !== null && newRows !== null && newRows < oldRows) {
        report(
          path,
          "test_deleted",
          "error",
          block.line,
          block.id,
          `${old?.each?.label ?? block.each?.label ?? "test"} rows fell from ${oldRows} to ${newRows}`,
        );
      } else if (old && (oldRows === null) !== (newRows === null)) {
        report(
          path,
          "test_deleted",
          "warning",
          block.line,
          block.id,
          "parameterized case count could not be compared statically",
        );
      }
      if (block.skip) {
        const stopped = head.tests.filter((test) => {
          const previous = before.get(test);
          return (
            test.chain.includes(block) &&
            previous !== undefined &&
            !previous.chain.some((old) => old.skip && (!old.skipMayRun || block.skipMayRun))
          );
        }).length;
        if (stopped > 0) {
          report(
            path,
            "test_skipped",
            block.skipMayRun ? "warning" : "error",
            block.line,
            block.id,
            block.skipMayRun
              ? `${block.skip} added; ${plural(stopped, "existing test")} may no longer run`
              : `${block.skip} added; ${plural(stopped, "existing test")} no longer run`,
          );
        }
      }
      if (block.only && !old?.only) {
        report(
          path,
          "test_focused",
          "error",
          block.line,
          block.id,
          `${block.only} added; the other tests in the file are silently skipped`,
        );
      }
    }

    for (const test of head.tests) {
      const previous = before.get(test);
      if (isDefinitelySkipped(test) || test.counts === null || previous?.counts === null) continue;
      const now = test.counts;
      const then = previous?.counts;
      if (then && now.assertions < then.assertions) {
        report(
          path,
          "assertions_removed",
          "error",
          test.line,
          test.id,
          `assertions fell from ${then.assertions} to ${now.assertions}`,
        );
      } else if (now.assertions === 0 && test.body !== null && test.body !== previous?.body) {
        report(
          path,
          "no_assertions",
          "warning",
          test.line,
          test.id,
          `${previous ? "changed" : "added"} test has no assertions`,
        );
      }
      if (then && now.strict < then.strict && now.loose > then.loose) {
        report(
          path,
          "assertion_loosened",
          "warning",
          test.line,
          test.id,
          `strict matchers fell from ${then.strict} to ${now.strict} while loose ones rose from ${then.loose} to ${now.loose}`,
        );
      }
    }
  }
  return findings;
}

function matchRewrites(removed: TestCase[], added: TestCase[]): [TestCase, TestCase][] {
  const pairs: [TestCase, TestCase][] = [];
  const used = new Set<TestCase>();
  for (const same of [
    (old: TestCase, renamed: TestCase) => old.body !== null && old.body === renamed.body,
    (old: TestCase, renamed: TestCase) => old.title === renamed.title,
  ]) {
    for (const old of removed) {
      const renamed = added.find((test) => !used.has(test) && !used.has(old) && same(old, test));
      if (!renamed) continue;
      used.add(old).add(renamed);
      pairs.push([old, renamed]);
    }
  }
  return pairs;
}

function pairBlocks(base: Suite | null, head: Suite | null): Map<Block, Block> {
  const matches = new Map<Block, Block>();
  const pairChildren = (oldParent: Block | null, newParent: Block | null) => {
    const oldBlocks = base?.blocks.filter((block) => block.parent === oldParent) ?? [];
    const newBlocks = head?.blocks.filter((block) => block.parent === newParent) ?? [];
    const used = new Set<Block>();
    const sameId = (a: Block, b: Block) => a.id === b.id && a.suite === b.suite;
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
    for (const next of newBlocks) {
      if (matches.has(next)) continue;
      const old = oldBlocks.find((block) => !used.has(block) && sameId(block, next));
      if (old) {
        matches.set(next, old);
        used.add(old);
      }
    }
    for (const next of newBlocks) {
      const old = matches.get(next);
      if (old) pairChildren(old, next);
    }
  };
  pairChildren(null, null);
  return matches;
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

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function scan(source: string, path: string): Scan {
  const plugins: ParserPlugin[] = /\.[cm]?tsx?$/.test(path) ? ["typescript"] : [];
  if (/\.(?:[cm]?jsx?|tsx)$/.test(path)) plugins.push("jsx");
  plugins.push("decorators");
  let program: Node;
  try {
    const file = parse(source, { sourceType: "unambiguous", errorRecovery: true, plugins });
    const [first] = file.errors ?? [];
    if (first) return { error: first.message };
    program = file.program;
  } catch (error) {
    return { error: (error as Error).message };
  }

  const aliases = new Map<string, string>();
  const namespaces = new Set<string>();
  const constants = new Map<string, Node | null>();
  const mutations = new Map<string, TableMutation[]>();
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
  const recordMutation = (target: Node, expression: Node, append: Node[] | null) => {
    let root = target;
    while (root.type === "MemberExpression" || root.type === "OptionalMemberExpression")
      root = root.object;
    if (root.type !== "Identifier") return;
    const changes = mutations.get(root.name) ?? [];
    changes.push({ at: expression.start ?? 0, topLevel: topLevel.has(expression), append });
    mutations.set(root.name, changes);
  };
  const bindings: AssertionBindings = {
    expect: new Set(["expect"]),
    assert: new Set(["assert"]),
    assertFunctions: new Set(),
  };
  const functions = new Map<string, Fn | null>();
  const collect = (node: Node) => {
    if (node.type === "VariableDeclarator" && node.init?.type === "Identifier") {
      recordMutation(node.init, node, null);
    }
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
      const member = node.callee;
      const method =
        !member.computed && member.property.type === "Identifier" ? member.property.name : null;
      if (method === null || MUTATING_ARRAY_METHODS.has(method)) {
        const append =
          method === "push" &&
          member.object.type === "Identifier" &&
          topLevel.has(node) &&
          node.arguments.every(
            (argument) =>
              argument.type !== "SpreadElement" && argument.type !== "ArgumentPlaceholder",
          )
            ? node.arguments
            : null;
        recordMutation(member.object, node, append);
      }
    }
    if (node.type === "CallExpression") {
      const callee = node.callee;
      const registersTable =
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier" &&
        (callee.property.name === "each" || callee.property.name === "for");
      if (!registersTable && topLevel.has(node)) {
        for (const argument of node.arguments) {
          if (argument.type === "Identifier") recordMutation(argument, node, null);
        }
      }
    } else if (node.type === "AssignmentExpression" && node.left.type === "MemberExpression") {
      recordMutation(node.left, node, null);
    } else if (node.type === "UpdateExpression" && node.argument.type === "MemberExpression") {
      recordMutation(node.argument, node, null);
    } else if (
      node.type === "UnaryExpression" &&
      node.operator === "delete" &&
      node.argument.type === "MemberExpression"
    ) {
      recordMutation(node.argument, node, null);
    }
    if (node.type === "VariableDeclaration") {
      for (const declaration of node.declarations) {
        if (declaration.id.type !== "Identifier") continue;
        const name = declaration.id.name;
        constants.set(
          name,
          constants.has(name) || node.kind !== "const" ? null : (declaration.init ?? null),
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
          continue;
        }
        const name =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : specifier.imported.value;
        if (NODE_ASSERT_FUNCTIONS.has(name)) bindings.assertFunctions.add(specifier.local.name);
        if (name === "strict") bindings.assert.add(specifier.local.name);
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
      define(functions, node.id.name, node);
    } else if (
      node.type === "VariableDeclarator" &&
      node.id.type === "Identifier" &&
      (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression")
    ) {
      define(functions, node.id.name, node.init);
    }
    for (const child of children(node)) collect(child);
  };
  collect(program);

  const registered = new Set<Node>();
  const register = (node: Node) => {
    if (
      node.type === "CallExpression" &&
      resolveApi(node.callee, aliases, namespaces, constants, mutations)
    ) {
      for (const arg of node.arguments) {
        const fn = arg.type === "Identifier" ? functions.get(arg.name) : undefined;
        if (fn) registered.add(fn);
      }
    }
    for (const child of children(node)) register(child);
  };
  register(program);

  const suite: Suite = { blocks: [], tests: [] };
  const text = (node: Node) => source.slice(node.start ?? 0, node.end ?? 0);

  const visit = (node: Node, chain: Block[]) => {
    const api =
      node.type === "CallExpression"
        ? resolveApi(node.callee, aliases, namespaces, constants, mutations)
        : undefined;
    const title = node.type === "CallExpression" ? node.arguments[0] : undefined;
    if (node.type !== "CallExpression" || !api || !title) {
      for (const child of children(node)) if (!registered.has(child)) visit(child, chain);
      return;
    }
    const name = titleText(title, text);
    const id = [...chain.map((block) => block.id), name].join(" › ");
    const block: Block = {
      id,
      parent: chain.at(-1) ?? null,
      line: node.loc?.start.line ?? 1,
      ...api,
    };
    suite.blocks.push(block);
    const rest = node.arguments.slice(1);
    let callback: Fn | null | undefined = rest.findLast(
      (arg) => arg.type === "ArrowFunctionExpression" || arg.type === "FunctionExpression",
    ) as Fn | undefined;
    if (!callback) {
      const named = rest.find((arg) => arg.type === "Identifier" && functions.has(arg.name));
      if (named?.type === "Identifier") callback = functions.get(named.name);
      else if (
        rest.some(
          (arg) =>
            arg.type === "Identifier" ||
            arg.type === "MemberExpression" ||
            arg.type === "CallExpression" ||
            arg.type === "OptionalCallExpression" ||
            arg.type === "ConditionalExpression" ||
            arg.type === "LogicalExpression" ||
            arg.type === "TSAsExpression",
        )
      ) {
        callback = null;
      }
    }
    const options = rest.find((arg) => arg.type === "ObjectExpression");
    if (options?.type === "ObjectExpression") {
      for (const property of options.properties) {
        if (
          property.type === "ObjectProperty" &&
          !property.computed &&
          ((property.key.type === "Identifier" && property.key.name === "skip") ||
            (property.key.type === "StringLiteral" && property.key.value === "skip"))
        ) {
          if (property.value.type === "BooleanLiteral" && !property.value.value) {
            if (!api.suite) {
              block.skip = null;
              block.skipMayRun = false;
            }
          } else {
            block.skip ??= "skip option";
            block.skipMayRun = property.value.type !== "BooleanLiteral";
          }
        }
      }
    }
    if (api.suite) {
      if (callback) visit(callback.body, [...chain, block]);
      return;
    }
    if (callback === undefined) block.skip ??= "test without callback";
    const context = callback?.params[0]?.type === "Identifier" ? callback.params[0].name : null;
    if (callback && !block.skip) {
      const skip = runtimeSkip(callback, context);
      if (skip) {
        block.skip = skip.label;
        block.skipMayRun = skip.mayRun;
      }
    }
    suite.tests.push({
      id,
      title: name,
      line: block.line,
      body: callback ? text(callback.body).replace(/\s+/g, " ") : null,
      counts:
        callback === null
          ? null
          : callback
            ? measure(callback.body, context, callback.params[0], bindings, functions)
            : { assertions: 0, strict: 0, loose: 0 },
      chain: [...chain, block],
    });
  };
  visit(program, []);
  return { suite };
}

function define(functions: Map<string, Fn | null>, name: string, fn: Fn) {
  functions.set(name, functions.has(name) ? null : fn);
}

function runtimeSkip(fn: Fn, context: string | null): { label: string; mayRun: boolean } | null {
  const param = fn.params[0];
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
  const namespaceName = namespaces.has(node.name) ? modifiers.shift()?.name : undefined;
  const name =
    namespaceName && isApiName(namespaceName)
      ? namespaceName
      : (aliases.get(node.name) ?? (isApiName(node.name) ? node.name : undefined));
  if (name === undefined) return undefined;
  if (!modifiers.every((modifier) => MODIFIERS.has(modifier.name))) return undefined;

  let skip = name.startsWith("x") ? name : null;
  let each: Api["each"] = null;
  for (const { name: modifier, args: modifierArgs, table: tagged } of modifiers) {
    const [first] = modifierArgs ?? [];
    const literal = first?.type === "BooleanLiteral" ? first.value : undefined;
    if (
      modifier === "skip" ||
      modifier === "todo" ||
      (modifier === "skipIf" && literal !== false) ||
      (modifier === "runIf" && literal !== true)
    ) {
      skip ??= `${name}.${modifier}`;
    }
    if (modifier === "each" || modifier === "for") {
      const info = tagged
        ? taggedRows(tagged)
        : tableRows(first, constants, mutations, callee.start ?? 0);
      each = { label: `${name}.${modifier}`, ...info };
    }
  }
  const only = name.startsWith("f")
    ? name
    : modifiers.some((modifier) => modifier.name === "only")
      ? `${name}.only`
      : null;
  return { suite: SUITE_FUNCTIONS.has(name), skip, only, each };
}

function tableRows(
  node: Node | null | undefined,
  constants: Map<string, Node | null>,
  mutations: Map<string, TableMutation[]>,
  at: number,
): { rows: number | null; signature: string | null } {
  if (node?.type !== "Identifier") return arrayRows(node);
  const appended: Node[] = [];
  for (const change of mutations.get(node.name) ?? []) {
    if (change.topLevel && change.at > at) continue;
    if (!change.append) return { rows: null, signature: null };
    appended.push(...change.append);
  }
  return arrayRows(constants.get(node.name), appended);
}

function arrayRows(
  node: Node | null | undefined,
  appended: Node[] = [],
): {
  rows: number | null;
  signature: string | null;
} {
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
  if (
    node.type === "StringLiteral" ||
    node.type === "NumericLiteral" ||
    node.type === "BooleanLiteral" ||
    node.type === "BigIntLiteral"
  ) {
    return JSON.stringify([node.type, node.value]);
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
  parameter: Node | undefined,
  fileBindings: AssertionBindings,
  functions: Map<string, Fn | null>,
): Counts {
  const counts: Counts = { assertions: 0, strict: 0, loose: 0 };
  const bindings: AssertionBindings = {
    expect: new Set(fileBindings.expect),
    assert: fileBindings.assert,
    assertFunctions: fileBindings.assertFunctions,
  };
  if (context) bindings.expect.add(`${context}.expect`);
  if (parameter?.type === "ObjectPattern") {
    for (const property of parameter.properties) {
      if (
        property.type === "ObjectProperty" &&
        property.key.type === "Identifier" &&
        property.key.name === "expect" &&
        property.value.type === "Identifier"
      ) {
        bindings.expect.add(property.value.name);
      }
    }
  }
  const active = new Set<Fn>();
  const visit = (node: Node) => {
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      countCall(node, context, bindings, counts);
      const helper =
        node.callee.type === "Identifier" ? functions.get(node.callee.name) : undefined;
      if (helper && !active.has(helper)) {
        active.add(helper);
        visit(helper.body);
        active.delete(helper);
      }
      if (
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier" &&
        CALLBACK_METHODS.has(node.callee.property.name) &&
        (node.callee.object.type !== "ArrayExpression" ||
          node.callee.object.elements.some((element) => element !== null))
      ) {
        for (const argument of node.arguments) {
          if (
            argument.type === "ArrowFunctionExpression" ||
            argument.type === "FunctionExpression"
          ) {
            visit(argument.body);
          }
        }
      }
      if (
        node.callee.type === "ArrowFunctionExpression" ||
        node.callee.type === "FunctionExpression"
      ) {
        visit(node.callee.body);
      }
    } else if (
      (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") &&
      node.property.type === "Identifier" &&
      CHAI_TERMINALS.has(node.property.name) &&
      isExpectChain(node.object, bindings)
    ) {
      counts.assertions++;
    }
    if (
      node !== body &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression")
    )
      return;
    for (const child of children(node)) visit(child);
  };
  visit(body);
  return counts;
}

function countCall(
  call: CallExpression | OptionalCallExpression,
  context: string | null,
  bindings: AssertionBindings,
  counts: Counts,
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
  if (STRICT_MATCHERS.has(matcher) || (throws && call.arguments.length > 0)) counts.strict++;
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
    if (current.computed || current.property.type !== "Identifier") return undefined;
    names.unshift(current.property.name);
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
