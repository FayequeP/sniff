import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type ParserPlugin, parse } from "@babel/parser";
import type { CallExpression, Node, OptionalCallExpression } from "@babel/types";
import type { Classification } from "../classify.js";
import { type ChangedFile, type Diff, git } from "../diff.js";
import type { WeakeningFinding } from "../verdict.js";

export interface TestFileVersions {
  path: string;
  base: string | null;
  head: string | null;
}

interface Block {
  key: string;
  id: string;
  line: number;
  skip: string | null;
  only: string | null;
  each: { label: string; rows: number } | null;
}

interface Counts {
  assertions: number;
  strict: number;
  loose: number;
}

interface TestCase {
  key: string;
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
  each: { label: string; rows: number } | null;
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

  const pairs: { path: string; base: Suite | null; head: Suite | null }[] = [];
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
    pairs.push({
      path: file.path,
      base: base === null ? null : (base as { suite: Suite }).suite,
      head: head === null ? null : (head as { suite: Suite }).suite,
    });
  }

  const before = new Map<TestCase, TestCase>();
  const lost = new Map<string, TestCase[]>();
  const pool = new Map<string, TestCase[]>();
  for (const { path, base, head } of pairs) {
    const baseTests = new Map(base?.tests.map((test) => [test.key, test]));
    const headKeys = new Set(head?.tests.map((test) => test.key));
    const removed = (base?.tests ?? []).filter((test) => !headKeys.has(test.key));
    const added = (head?.tests ?? []).filter((test) => {
      const match = baseTests.get(test.key);
      if (match) before.set(test, match);
      return !match;
    });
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

  for (const { path, base, head } of pairs) {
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
    const unmatched = head.tests.filter((test) => !before.has(test)).length;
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

    const baseBlocks = new Map(base?.blocks.map((block) => [block.key, block]));
    const baseOnlys = new Set(base?.blocks.filter((block) => block.only).map((block) => block.key));
    for (const block of head.blocks) {
      const old = baseBlocks.get(block.key)?.each;
      if (old && block.each && block.each.rows < old.rows) {
        report(
          path,
          "test_deleted",
          "error",
          block.line,
          block.id,
          `${block.each.label} rows fell from ${old.rows} to ${block.each.rows}`,
        );
      }
      if (block.skip) {
        const stopped = head.tests.filter((test) => {
          const previous = before.get(test);
          return test.chain.includes(block) && previous !== undefined && !isSkipped(previous);
        }).length;
        if (stopped > 0) {
          report(
            path,
            "test_skipped",
            "error",
            block.line,
            block.id,
            `${block.skip} added; ${plural(stopped, "existing test")} no longer run`,
          );
        }
      }
      if (block.only && !baseOnlys.has(block.key)) {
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
      if (isSkipped(test) || test.counts === null || previous?.counts === null) continue;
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

function isSkipped(test: TestCase): boolean {
  return test.chain.some((block) => block.skip !== null);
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
  const functions = new Map<string, Fn | null>();
  const collect = (node: Node) => {
    if (node.type === "ImportDeclaration" && RUNNERS.has(node.source.value)) {
      for (const specifier of node.specifiers) {
        if (specifier.type !== "ImportSpecifier") continue;
        const { imported } = specifier;
        const name = imported.type === "Identifier" ? imported.name : imported.value;
        if (isApiName(name)) aliases.set(specifier.local.name, name);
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
    if (node.type === "CallExpression" && resolveApi(node.callee, aliases)) {
      for (const arg of node.arguments) {
        const fn = arg.type === "Identifier" ? functions.get(arg.name) : undefined;
        if (fn) registered.add(fn);
      }
    }
    for (const child of children(node)) register(child);
  };
  register(program);

  const suite: Suite = { blocks: [], tests: [] };
  const seen = new Map<string, number>();
  const seenBlocks = new Map<string, number>();
  const text = (node: Node) => source.slice(node.start ?? 0, node.end ?? 0);

  const visit = (node: Node, chain: Block[]) => {
    const api = node.type === "CallExpression" ? resolveApi(node.callee, aliases) : undefined;
    const title = node.type === "CallExpression" ? node.arguments[0] : undefined;
    if (node.type !== "CallExpression" || !api || !title) {
      for (const child of children(node)) if (!registered.has(child)) visit(child, chain);
      return;
    }
    const name = titleText(title, text);
    const id = [...chain.map((block) => block.id), name].join(" › ");
    const index = seenBlocks.get(id) ?? 0;
    seenBlocks.set(id, index + 1);
    const block: Block = { key: `${id}#${index}`, id, line: node.loc?.start.line ?? 1, ...api };
    suite.blocks.push(block);
    const rest = node.arguments.slice(1);
    let callback: Fn | null | undefined = rest.findLast(
      (arg) => arg.type === "ArrowFunctionExpression" || arg.type === "FunctionExpression",
    ) as Fn | undefined;
    if (!callback) {
      const named = rest.find((arg) => arg.type === "Identifier" && functions.has(arg.name));
      if (named?.type === "Identifier") callback = functions.get(named.name);
      else if (rest.some((arg) => arg.type === "Identifier" || arg.type === "MemberExpression")) {
        callback = null;
      }
    }
    if (api.suite) {
      if (callback) visit(callback.body, [...chain, block]);
      return;
    }
    const occurrence = seen.get(id) ?? 0;
    seen.set(id, occurrence + 1);
    const context = callback?.params[0]?.type === "Identifier" ? callback.params[0].name : null;
    suite.tests.push({
      key: `${id}#${occurrence}`,
      id,
      title: name,
      line: block.line,
      body: callback ? text(callback.body).replace(/\s+/g, " ") : null,
      counts:
        callback === null
          ? null
          : callback
            ? measure(callback.body, context)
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

function isApiName(name: string): boolean {
  return TEST_FUNCTIONS.has(name) || SUITE_FUNCTIONS.has(name);
}

function resolveApi(
  callee: CallExpression["callee"],
  aliases: Map<string, string>,
): Api | undefined {
  const modifiers: { name: string; args: CallExpression["arguments"] | null }[] = [];
  let args: CallExpression["arguments"] | null = null;
  let node: Node = callee;
  for (;;) {
    if (node.type === "CallExpression") {
      args = node.arguments;
      node = node.callee;
    } else if (node.type === "TaggedTemplateExpression") {
      args = null;
      node = node.tag;
    } else if (
      node.type === "MemberExpression" &&
      !node.computed &&
      node.property.type === "Identifier"
    ) {
      modifiers.unshift({ name: node.property.name, args });
      args = null;
      node = node.object;
    } else break;
  }
  if (node.type !== "Identifier") return undefined;
  const name = aliases.get(node.name) ?? (isApiName(node.name) ? node.name : undefined);
  if (name === undefined) return undefined;
  if (!modifiers.every((modifier) => MODIFIERS.has(modifier.name))) return undefined;

  let skip = name.startsWith("x") ? name : null;
  let each: Api["each"] = null;
  for (const { name: modifier, args: modifierArgs } of modifiers) {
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
    if (
      (modifier === "each" || modifier === "for") &&
      first?.type === "ArrayExpression" &&
      first.elements.every((element) => element !== null && element.type !== "SpreadElement")
    ) {
      each = { label: `${name}.${modifier}`, rows: first.elements.length };
    }
  }
  const only = name.startsWith("f")
    ? name
    : modifiers.some((modifier) => modifier.name === "only")
      ? `${name}.only`
      : null;
  return { suite: SUITE_FUNCTIONS.has(name), skip, only, each };
}

function titleText(node: Node, text: (node: Node) => string): string {
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? text(node);
  }
  return text(node);
}

function measure(body: Node, context: string | null): Counts {
  const counts: Counts = { assertions: 0, strict: 0, loose: 0 };
  const visit = (node: Node) => {
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      countCall(node, context, counts);
    } else if (
      (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") &&
      node.property.type === "Identifier" &&
      CHAI_TERMINALS.has(node.property.name) &&
      isExpectChain(node.object)
    ) {
      counts.assertions++;
    }
    for (const child of children(node)) visit(child);
  };
  visit(body);
  return counts;
}

function countCall(
  call: CallExpression | OptionalCallExpression,
  context: string | null,
  counts: Counts,
) {
  const path = memberPath(call.callee);
  if (path?.[0] === "assert") counts.assertions++;
  else if (context !== null && path?.[0] === context && CONTEXT_ASSERTIONS.has(path[1] ?? "")) {
    counts.assertions++;
  } else if (
    path?.length === 2 &&
    path[0] === "expect" &&
    (path[1] === "anything" || path[1] === "any")
  ) {
    counts.loose++;
  }

  const { callee } = call;
  if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") return;
  if (callee.property.type !== "Identifier" || !isExpectChain(callee.object)) return;
  counts.assertions++;
  const matcher = callee.property.name;
  const throws = THROW_MATCHERS.has(matcher);
  if (STRICT_MATCHERS.has(matcher) || (throws && call.arguments.length > 0)) counts.strict++;
  else if (LOOSE_MATCHERS.has(matcher) || throws) counts.loose++;
}

function isExpectCall(node: Node): boolean {
  if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return false;
  const path = memberPath(node.callee);
  return (
    path?.[0] === "expect" &&
    (path.length === 1 || (path.length === 2 && (path[1] === "soft" || path[1] === "poll")))
  );
}

function isExpectChain(node: Node): boolean {
  let current = node;
  while (current.type === "MemberExpression" || current.type === "OptionalMemberExpression") {
    current = current.object;
  }
  return isExpectCall(current);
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
