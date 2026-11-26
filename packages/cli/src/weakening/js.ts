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
  id: string;
  line: number;
  skip: string | null;
  only: string | null;
}

interface Counts {
  assertions: number;
  strict: number;
  loose: number;
}

interface TestCase extends Counts {
  key: string;
  id: string;
  line: number;
  body: string | null;
  chain: Block[];
}

interface Suite {
  blocks: Block[];
  tests: TestCase[];
}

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
const SKIP_MODIFIERS = new Set(["skip", "todo", "skipIf"]);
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
  const pairs = files.flatMap((file) => {
    const base = file.base === null ? null : scan(file.base, file.path);
    const head = file.head === null ? null : scan(file.head, file.path);
    return base === undefined || head === undefined ? [] : [{ path: file.path, base, head }];
  });

  const renamed = new Map<string, number>();
  for (const { base, head } of pairs) {
    const baseKeys = new Set(base?.tests.map((test) => test.key));
    for (const test of head?.tests ?? []) {
      if (test.body !== null && !baseKeys.has(test.key)) {
        renamed.set(test.body, (renamed.get(test.body) ?? 0) + 1);
      }
    }
  }
  const takeRenamed = (body: string | null) => {
    const left = body === null ? 0 : (renamed.get(body) ?? 0);
    if (body === null || left === 0) return false;
    renamed.set(body, left - 1);
    return true;
  };

  const findings: WeakeningFinding[] = [];
  for (const { path, base, head } of pairs) {
    const report = (
      rule: WeakeningFinding["rule"],
      severity: WeakeningFinding["severity"],
      line: number,
      test: string | null,
      detail: string,
    ) =>
      findings.push({
        rule,
        severity,
        file: path,
        line,
        test: test === null ? null : `${path} › ${test}`,
        detail,
      });

    if (head === null) {
      const lost = (base?.tests ?? []).filter((test) => !takeRenamed(test.body));
      if (lost.length > 0) {
        report(
          "test_file_deleted",
          "error",
          1,
          null,
          `test file deleted with ${plural(lost.length, "test")} not found in another changed test file`,
        );
      }
      continue;
    }

    const baseTests = new Map(base?.tests.map((test) => [test.key, test]));
    const headKeys = new Set(head.tests.map((test) => test.key));
    const removed = (base?.tests ?? []).filter((test) => !headKeys.has(test.key));
    const lost = removed.filter((test) => !takeRenamed(test.body));
    const added = head.tests.filter((test) => !baseTests.has(test.key)).length;
    const rewritten = Math.max(0, added - (removed.length - lost.length));
    for (const test of lost.slice(rewritten)) {
      report(
        "test_deleted",
        "error",
        test.line,
        test.id,
        "test removed and not found renamed in another changed test file",
      );
    }

    const ranBefore = new Set(
      [...baseTests.values()].filter((test) => !isSkipped(test)).map((test) => test.key),
    );
    const baseSkips = new Set(base?.blocks.filter((block) => block.skip).map((block) => block.id));
    const baseOnlys = new Set(base?.blocks.filter((block) => block.only).map((block) => block.id));
    for (const block of head.blocks) {
      if (block.skip && !baseSkips.has(block.id)) {
        const stopped = head.tests.filter(
          (test) => test.chain.includes(block) && ranBefore.has(test.key),
        ).length;
        if (stopped > 0) {
          report(
            "test_skipped",
            "error",
            block.line,
            block.id,
            `${block.skip} added; ${plural(stopped, "existing test")} no longer run`,
          );
        }
      }
      if (block.only && !baseOnlys.has(block.id)) {
        report(
          "test_focused",
          "error",
          block.line,
          block.id,
          `${block.only} added; the other tests in the file are silently skipped`,
        );
      }
    }

    for (const test of head.tests) {
      if (isSkipped(test)) continue;
      const before = baseTests.get(test.key);
      if (before && test.assertions < before.assertions) {
        report(
          "assertions_removed",
          "error",
          test.line,
          test.id,
          `assertions fell from ${before.assertions} to ${test.assertions}`,
        );
      } else if (test.assertions === 0 && test.body !== null && test.body !== before?.body) {
        report(
          "no_assertions",
          "warning",
          test.line,
          test.id,
          `${before ? "changed" : "added"} test has no assertions`,
        );
      }
      if (before && test.strict < before.strict && test.loose > before.loose) {
        report(
          "assertion_loosened",
          "warning",
          test.line,
          test.id,
          `strict matchers fell from ${before.strict} to ${test.strict} while loose ones rose from ${before.loose} to ${test.loose}`,
        );
      }
    }
  }
  return findings;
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

function scan(source: string, path: string): Suite | undefined {
  const plugins: ParserPlugin[] = /\.[cm]?tsx?$/.test(path) ? ["typescript"] : [];
  if (/\.(?:[cm]?jsx?|tsx)$/.test(path)) plugins.push("jsx");
  let program: Node;
  try {
    program = parse(source, { sourceType: "unambiguous", errorRecovery: true, plugins }).program;
  } catch {
    return undefined;
  }

  const suite: Suite = { blocks: [], tests: [] };
  const seen = new Map<string, number>();
  const text = (node: Node) => source.slice(node.start ?? 0, node.end ?? 0);

  const visit = (node: Node, chain: Block[]) => {
    const api = node.type === "CallExpression" ? resolveApi(node.callee) : undefined;
    const title = node.type === "CallExpression" ? node.arguments[0] : undefined;
    if (node.type !== "CallExpression" || !api || !title) {
      for (const child of children(node)) visit(child, chain);
      return;
    }
    const id = [...chain.map((block) => block.id), titleText(title, text)].join(" › ");
    const block: Block = { id, line: node.loc?.start.line ?? 1, skip: api.skip, only: api.only };
    suite.blocks.push(block);
    const callback = node.arguments.find(
      (arg) => arg.type === "ArrowFunctionExpression" || arg.type === "FunctionExpression",
    );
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
      line: block.line,
      body: callback ? text(callback.body).replace(/\s+/g, " ") : null,
      chain: [...chain, block],
      ...(callback ? measure(callback.body, context) : { assertions: 0, strict: 0, loose: 0 }),
    });
  };
  visit(program, []);
  return suite;
}

function resolveApi(
  callee: CallExpression["callee"],
): { suite: boolean; skip: string | null; only: string | null } | undefined {
  const modifiers: string[] = [];
  let node: Node = callee;
  for (;;) {
    if (node.type === "CallExpression") node = node.callee;
    else if (node.type === "TaggedTemplateExpression") node = node.tag;
    else if (
      node.type === "MemberExpression" &&
      !node.computed &&
      node.property.type === "Identifier"
    ) {
      modifiers.unshift(node.property.name);
      node = node.object;
    } else break;
  }
  if (node.type !== "Identifier") return undefined;
  const { name } = node;
  const suite = SUITE_FUNCTIONS.has(name);
  if (!suite && !TEST_FUNCTIONS.has(name)) return undefined;
  if (!modifiers.every((modifier) => MODIFIERS.has(modifier))) return undefined;
  const skipModifier = modifiers.find((modifier) => SKIP_MODIFIERS.has(modifier));
  const skip = name.startsWith("x") ? name : skipModifier ? `${name}.${skipModifier}` : null;
  const only = name.startsWith("f") ? name : modifiers.includes("only") ? `${name}.only` : null;
  return { suite, skip, only };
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
  if (isExpectCall(call)) counts.assertions++;
  else if (path?.[0] === "assert") counts.assertions++;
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
