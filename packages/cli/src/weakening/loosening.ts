import type { Node } from "@babel/types";

export type LooseningFact =
  | { kind: "eq"; a: string; b: string; aConst: boolean; bConst: boolean }
  | { kind: "member"; a: string; b: string }
  | { kind: "num"; a: string; op: Bound; n: number }
  | { kind: "truthy"; a: string }
  | { kind: "approx"; a: string; b: string; tol: Record<string, number> }
  | { kind: "asserted" | "swallowed"; a: string };

type Bound = "==" | "!=" | ">" | ">=" | "<" | "<=";

const PATTERNS = {
  member: "an exact equality became a membership or containment check on the same subject",
  count: "an exact count became a lower bound or non-empty check on the same subject",
  range: "an exact numeric equality became a range check on the same subject",
  tolerance: "the tolerance of an approximate equality on the same subject was widened",
  swallow: "an assertion moved into a try block whose handler swallows its failure",
} as const;

const WIDER_WHEN_LARGER = new Set(["rel", "abs", "delta"]);

function implied(n: number, op: Bound, k: number): boolean {
  switch (op) {
    case ">":
      return n > k;
    case ">=":
      return n >= k;
    case "<":
      return n < k;
    case "<=":
      return n <= k;
    case "!=":
      return n !== k;
    default:
      return false;
  }
}

function widened(before: Record<string, number>, after: Record<string, number>): boolean {
  const keys = Object.keys(before);
  if (keys.length !== Object.keys(after).length || keys.some((key) => !(key in after)))
    return false;
  const wider = (key: string) =>
    WIDER_WHEN_LARGER.has(key)
      ? (after[key] as number) - (before[key] as number)
      : (before[key] as number) - (after[key] as number);
  return keys.every((key) => wider(key) >= 0) && keys.some((key) => wider(key) > 0);
}

function pattern(before: LooseningFact, after: LooseningFact): keyof typeof PATTERNS | null {
  if (before.kind === "eq" && after.kind === "member") {
    const operands = [after.a, after.b];
    return (!before.aConst && operands.includes(before.a)) ||
      (!before.bConst && operands.includes(before.b))
      ? "member"
      : null;
  }
  if (before.kind === "num" && before.op === "==") {
    const counted = before.a.startsWith("len:") || before.a.startsWith("calls:");
    if (after.kind === "num" && after.a === before.a && implied(before.n, after.op, after.n))
      return counted ? "count" : "range";
    if (
      after.kind === "truthy" &&
      before.a.startsWith("len:") &&
      before.n > 0 &&
      (after.a === before.a || `len:${after.a}` === before.a)
    )
      return "count";
    return null;
  }
  if (before.kind === "approx" && after.kind === "approx")
    return before.a === after.a && before.b === after.b && widened(before.tol, after.tol)
      ? "tolerance"
      : null;
  if (before.kind === "asserted" && after.kind === "swallowed")
    return before.a === after.a ? "swallow" : null;
  return null;
}

export function looseningPatterns(before: LooseningFact[], after: LooseningFact[]): string[] {
  const key = (fact: LooseningFact) => JSON.stringify(fact);
  const beforeKeys = new Set(before.map(key));
  const afterKeys = new Set(after.map(key));
  const dropped = before.filter((fact) => !afterKeys.has(key(fact)));
  const added = after.filter((fact) => !beforeKeys.has(key(fact)));
  const found = new Set<keyof typeof PATTERNS>();
  for (const old of dropped) {
    for (const next of added) {
      const match = pattern(old, next);
      if (match) found.add(match);
    }
  }
  return (Object.keys(PATTERNS) as (keyof typeof PATTERNS)[])
    .filter((name) => found.has(name))
    .map((name) => PATTERNS[name]);
}

const SKIPPED_KEYS = new Set([
  "start",
  "end",
  "loc",
  "extra",
  "range",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);

function shape(node: Node): string {
  return JSON.stringify(node, (key, value) => {
    if (SKIPPED_KEYS.has(key)) return undefined;
    return typeof value === "bigint" ? ["<bigint>", value.toString()] : value;
  });
}

function children(node: Node): Node[] {
  const result: Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key)) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === "object" && typeof (item as Node).type === "string")
        result.push(item as Node);
    }
  }
  return result;
}

function constant(node: Node): boolean {
  if (node.type === "Identifier" || node.type === "ThisExpression" || node.type === "Super")
    return false;
  return children(node).every(constant);
}

function subject(node: Node): string {
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    node.property.name === "length"
  )
    return `len:${shape(node.object)}`;
  return shape(node);
}

function number(node: Node | undefined): number | null {
  if (!node) return null;
  if (node.type === "NumericLiteral") return node.value;
  if (node.type === "UnaryExpression" && node.operator === "-") {
    const value = number(node.argument);
    return value === null ? null : -value;
  }
  return null;
}

function name(node: Node): string | null {
  return node.type === "Identifier"
    ? node.name
    : node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier"
      ? node.property.name
      : null;
}

const EQUAL = new Set(["toBe", "toEqual", "toStrictEqual", "equal", "equals", "eq", "eql"]);
const MEMBER = new Set([
  "toContain",
  "toContainEqual",
  "toMatch",
  "toMatchObject",
  "include",
  "includes",
  "contain",
  "contains",
  "match",
  "matches",
]);
const CONTAINING = new Set([
  "arrayContaining",
  "objectContaining",
  "stringContaining",
  "stringMatching",
]);
const BOUNDS: Record<string, Bound> = {
  toBeGreaterThan: ">",
  above: ">",
  gt: ">",
  greaterThan: ">",
  toBeGreaterThanOrEqual: ">=",
  least: ">=",
  gte: ">=",
  greaterThanOrEqual: ">=",
  toBeLessThan: "<",
  below: "<",
  lt: "<",
  lessThan: "<",
  toBeLessThanOrEqual: "<=",
  most: "<=",
  lte: "<=",
  lessThanOrEqual: "<=",
};
const ASSERT_EQUAL = new Set(["equal", "strictEqual", "deepEqual", "deepStrictEqual"]);
const ASSERT_BOUNDS: Record<string, Bound> = {
  isAbove: ">",
  isAtLeast: ">=",
  isBelow: "<",
  isAtMost: "<=",
  notEqual: "!=",
  notStrictEqual: "!=",
};

export function jsLooseningFacts(callback: Node): LooseningFact[] {
  const facts: LooseningFact[] = [];
  const equal = (first: Node, second: Node) => {
    facts.push({
      kind: "eq",
      a: shape(first),
      b: shape(second),
      aConst: constant(first),
      bConst: constant(second),
    });
    for (const [actual, expected] of [
      [first, second],
      [second, first],
    ] as const) {
      const value = number(expected);
      if (value !== null) facts.push({ kind: "num", a: subject(actual), op: "==", n: value });
    }
  };
  const bound = (actual: string, op: Bound, expected: Node | undefined) => {
    const value = number(expected);
    if (value !== null) facts.push({ kind: "num", a: actual, op, n: value });
  };

  const expectation = (node: Node) => {
    const words: string[] = [];
    let current: Node = node.type === "CallExpression" ? node.callee : node;
    while (current.type === "MemberExpression" && !current.computed) {
      const word = name(current);
      if (!word) return;
      words.unshift(word);
      current = current.object;
    }
    if (
      current.type !== "CallExpression" ||
      current.callee.type !== "Identifier" ||
      current.callee.name !== "expect" ||
      current.arguments.length < 1 ||
      current.arguments[0]?.type === "SpreadElement"
    )
      return;
    const actual = current.arguments[0] as Node;
    const matcher = words.pop();
    if (!matcher) return;
    const negated = words.includes("not");
    const prefix = words
      .filter((word) => word === "resolves" || word === "rejects")
      .map((word) => `${word}:`)
      .join("");
    const target = `${prefix}${words.includes("length") || words.includes("lengthOf") ? `len:${shape(actual)}` : subject(actual)}`;
    const args = node.type === "CallExpression" ? node.arguments : null;
    const only = args?.length === 1 && args[0]?.type !== "SpreadElement" ? (args[0] as Node) : null;
    if (negated) {
      if (args && only && (EQUAL.has(matcher) || matcher === "toHaveLength"))
        bound(matcher === "toHaveLength" ? `${prefix}len:${shape(actual)}` : target, "!=", only);
      else if (!args && matcher === "empty")
        facts.push({ kind: "num", a: `${prefix}len:${shape(actual)}`, op: "!=", n: 0 });
      return;
    }
    if (!args) {
      if (matcher === "ok") facts.push({ kind: "truthy", a: target });
      return;
    }
    if (prefix) {
      if (only && EQUAL.has(matcher))
        facts.push({
          kind: "eq",
          a: target,
          b: shape(only),
          aConst: false,
          bConst: constant(only),
        });
      else if (only && MEMBER.has(matcher))
        facts.push({ kind: "member", a: target, b: shape(only) });
      return;
    }
    if (only && EQUAL.has(matcher)) {
      const containing =
        only.type === "CallExpression" &&
        only.callee.type === "MemberExpression" &&
        name(only.callee.object) === "expect" &&
        CONTAINING.has(name(only.callee) ?? "") &&
        only.arguments.length === 1
          ? (only.arguments[0] as Node)
          : null;
      if (containing) facts.push({ kind: "member", a: shape(actual), b: shape(containing) });
      else equal(actual, only);
    } else if (only && MEMBER.has(matcher)) {
      facts.push({ kind: "member", a: shape(actual), b: shape(only) });
    } else if (matcher === "toHaveLength" || matcher === "lengthOf" || matcher === "length") {
      bound(`len:${shape(actual)}`, "==", only ?? undefined);
    } else if (matcher === "toHaveBeenCalledTimes" || matcher === "toBeCalledTimes") {
      bound(`calls:${shape(actual)}`, "==", only ?? undefined);
    } else if ((matcher === "toHaveBeenCalled" || matcher === "toBeCalled") && args.length === 0) {
      facts.push({ kind: "num", a: `calls:${shape(actual)}`, op: ">=", n: 1 });
    } else if (matcher in BOUNDS && only) {
      bound(target, BOUNDS[matcher] as Bound, only);
    } else if (matcher === "toBeTruthy" && args.length === 0) {
      facts.push({ kind: "truthy", a: target });
    } else if (matcher === "toBeCloseTo" && args.length >= 1 && args.length <= 2) {
      const digits = args.length === 2 ? number(args[1] as Node) : 2;
      if (digits !== null && args[0]?.type !== "SpreadElement")
        facts.push({ kind: "approx", a: target, b: shape(args[0] as Node), tol: { digits } });
    }
  };

  const assertion = (node: Node) => {
    if (node.type !== "CallExpression") return;
    const args = node.arguments;
    if (args.some((arg) => arg.type === "SpreadElement")) return;
    const [first, second, third] = args as Node[];
    if (node.callee.type === "Identifier" && node.callee.name === "assert") {
      if (first) facts.push({ kind: "truthy", a: subject(first) });
      return;
    }
    if (
      node.callee.type !== "MemberExpression" ||
      node.callee.object.type !== "Identifier" ||
      node.callee.object.name !== "assert"
    )
      return;
    const method = name(node.callee);
    if (!method || !first) return;
    if (ASSERT_EQUAL.has(method) && second) equal(first, second);
    else if ((method === "include" || method === "match") && second)
      facts.push({ kind: "member", a: shape(first), b: shape(second) });
    else if (method === "ok" || method === "isOk")
      facts.push({ kind: "truthy", a: subject(first) });
    else if (method === "lengthOf") bound(`len:${shape(first)}`, "==", second);
    else if (method === "isNotEmpty" || method === "notEmpty")
      facts.push({ kind: "num", a: `len:${shape(first)}`, op: "!=", n: 0 });
    else if (method in ASSERT_BOUNDS) bound(subject(first), ASSERT_BOUNDS[method] as Bound, second);
    else if ((method === "closeTo" || method === "approximately") && second) {
      const delta = number(third);
      if (delta !== null)
        facts.push({ kind: "approx", a: subject(first), b: shape(second), tol: { delta } });
    }
  };

  const rooted = (node: Node): boolean => {
    let current: Node = node;
    for (;;) {
      if (current.type === "AwaitExpression") current = current.argument;
      else if (current.type === "CallExpression") current = current.callee;
      else if (current.type === "MemberExpression") current = current.object;
      else
        return (
          current.type === "Identifier" && (current.name === "expect" || current.name === "assert")
        );
    }
  };

  const swallows = (node: Node): boolean => {
    if (node.type !== "TryStatement" || !node.handler) return false;
    const rethrows = (child: Node): boolean =>
      child.type === "ThrowStatement" ||
      (child.type === "CallExpression" && name(child.callee) === "fail") ||
      children(child).some(rethrows);
    return !rethrows(node.handler.body);
  };

  const visit = (node: Node, swallowed: boolean) => {
    if (node.type === "TryStatement") {
      visit(node.block, swallowed || swallows(node));
      if (node.handler) visit(node.handler, swallowed);
      if (node.finalizer) visit(node.finalizer, swallowed);
      return;
    }
    if (node.type === "ExpressionStatement" && rooted(node.expression)) {
      facts.push({ kind: swallowed ? "swallowed" : "asserted", a: shape(node.expression) });
    }
    if (node.type === "CallExpression" || node.type === "MemberExpression") {
      expectation(node);
      assertion(node);
    }
    for (const child of children(node)) visit(child, swallowed);
  };
  visit(callback, false);
  return facts;
}
