import { createHash } from "node:crypto";
import type { Node, Parser } from "web-tree-sitter";
import type { LooseningFact } from "../../weakening/loosening.js";
import type { TestFacts } from "../types.js";

type Literal = { elems?: string[]; text?: string };
type Bound = "==" | "!=" | ">" | ">=" | "<" | "<=";

const TEST_ATTRIBUTES = new Set(["rstest", "test_case", "quickcheck", "wasm_bindgen_test"]);
const ASSERTION = /^(?:debug_|prop_)?assert(?:_[a-z0-9_]+)?$/;
const APPROX = new Set(["assert_relative_eq", "assert_abs_diff_eq", "relative_eq", "abs_diff_eq"]);
const TOLERANCE: Record<string, string> = { epsilon: "abs", max_relative: "rel" };
const FLIP: Record<Bound, Bound> = {
  "==": "==",
  "!=": "!=",
  ">": "<",
  ">=": "<=",
  "<": ">",
  "<=": ">=",
};
const WEAK_METHODS = new Set(["unwrap", "expect", "unwrap_err", "expect_err"]);
const VARIANTS: Record<string, string> = { is_ok: "Ok", is_err: "Err", is_some: "Some" };

interface Attribute {
  name: string;
  path: string;
  args: string | null;
}

export function scanRust(parser: Parser, source: string): TestFacts[] | string {
  const tree = parser.parse(source);
  if (!tree) return "the Rust parser returned no tree";
  try {
    const root = tree.rootNode;
    if (root.hasError) {
      const error = firstError(root);
      return `Rust syntax error at line ${(error?.startPosition.row ?? 0) + 1}`;
    }
    const tests: TestFacts[] = [];
    const failure = collect(parser, root, [], [], tests);
    return failure ?? tests;
  } finally {
    tree.delete();
  }
}

function firstError(node: Node): Node | null {
  if (node.type === "ERROR" || node.isMissing) return node;
  for (const child of node.children) {
    if (child && (child.hasError || child.isMissing)) return firstError(child) ?? child;
  }
  return null;
}

function collect(
  parser: Parser,
  container: Node,
  modules: string[],
  inherited: string[],
  tests: TestFacts[],
): string | null {
  for (const item of container.namedChildren) {
    if (!item) continue;
    if (item.type === "mod_item") {
      const body = item.childForFieldName("body");
      const name = item.childForFieldName("name")?.text;
      if (!body || !name) continue;
      const gates = attributesOf(item)
        .filter((attribute) => attribute.name === "cfg" && norm(attribute.args ?? "") !== "(test)")
        .map((attribute) => `#[cfg${attribute.args ?? ""}]`);
      const failure = collect(parser, body, [...modules, name], [...inherited, ...gates], tests);
      if (failure) return failure;
    } else if (item.type === "function_item") {
      const test = testFunction(item, modules, inherited);
      if (test) tests.push(test);
    } else if (item.type === "macro_invocation") {
      const name = macroName(item);
      const body = item.namedChildren.find((child) => child?.type === "token_tree");
      if (!body || !/#\s*\[\s*test\b/.test(body.text)) continue;
      if (name !== "proptest") return `tests generated inside ${name}! cannot be analysed`;
      tests.push(...proptests(body, modules, inherited));
    }
  }
  return null;
}

function attributesOf(item: Node): Attribute[] {
  const attributes: Attribute[] = [];
  for (let node = item.previousSibling; node; node = node.previousSibling) {
    if (node.type === "line_comment" || node.type === "block_comment") continue;
    if (node.type !== "attribute_item") break;
    const attribute = node.namedChildren.find((child) => child?.type === "attribute");
    const path = attribute?.namedChildren[0];
    if (!attribute || !path) continue;
    attributes.unshift({
      path: norm(path.text),
      name: norm(path.text).split("::").at(-1) ?? "",
      args: attribute.childForFieldName("arguments")?.text ?? null,
    });
  }
  return attributes;
}

function testFunction(item: Node, modules: string[], inherited: string[]): TestFacts | null {
  const attributes = attributesOf(item);
  if (
    !attributes.some(
      (attribute) => attribute.name === "test" || TEST_ATTRIBUTES.has(attribute.path),
    )
  )
    return null;
  const nameNode = item.childForFieldName("name");
  const body = item.childForFieldName("body");
  if (!nameNode || !body) return null;
  const skips = [...inherited];
  const cases: { key: string; skips: string[] }[] = [];
  const rows: { key: string; skips: string[] }[] = [];
  for (const attribute of attributes) {
    if (attribute.name === "ignore") skips.push("#[ignore]");
    else if (attribute.name === "cfg") skips.push(`#[cfg${norm(attribute.args ?? "")}]`);
    else if (
      attribute.name === "cfg_attr" &&
      splitArgs(attribute.args ?? "")
        .slice(1)
        .some((arg) => /^ignore\b/.test(arg))
    )
      skips.push("#[cfg_attr(…, ignore)]");
    else if (attribute.path === "case" || attribute.path.startsWith("case::")) {
      const label = attribute.path.slice("case::".length);
      cases.push({ key: `case_${cases.length + 1}${label ? `_${label}` : ""}`, skips: [] });
    } else if (attribute.path === "test_case") {
      const [args = "", name] = (attribute.args ?? "").slice(1, -1).split(/;(?=\s*"[^"]*"\s*$)/);
      rows.push({
        key: name ? JSON.parse(name.trim()) : norm(args.replace(/=>.*$/s, "")),
        skips: [],
      });
    }
  }
  if (firstIsReturn(body)) skips.push("an early return");
  const facts = bodyFacts(body);
  return {
    name: [...modules, nameNode.text].join("::"),
    line: nameNode.startPosition.row + 1,
    hash: hash(body.text),
    assertions: facts.assertions,
    skips,
    expectsPanic: attributes.some((attribute) => attribute.name === "should_panic"),
    params: [
      ...(cases.length ? [{ group: "case", rows: cases }] : []),
      ...(rows.length ? [{ group: "test_case", rows }] : []),
    ],
    patterns: facts.patterns,
  };
}

function proptests(body: Node, modules: string[], inherited: string[]): TestFacts[] {
  const tests: TestFacts[] = [];
  const text = body.text;
  const pattern = /#\s*\[\s*test\s*\]\s*fn\s+([A-Za-z_][A-Za-z0-9_]*)/g;
  const starts = [...text.matchAll(pattern)];
  starts.forEach((match, index) => {
    const end = starts[index + 1]?.index ?? text.length;
    const chunk = text.slice(match.index, end);
    tests.push({
      name: [...modules, match[1] ?? ""].join("::"),
      line: body.startPosition.row + 1 + (text.slice(0, match.index).match(/\n/g)?.length ?? 0),
      hash: hash(chunk.slice(chunk.indexOf("{"))),
      assertions: chunk.match(/\b(?:prop_)?assert(?:_[a-z0-9_]+)?!/g)?.length ?? 0,
      skips: [...inherited],
      params: [],
      patterns: [],
    });
  });
  return tests;
}

function firstIsReturn(body: Node): boolean {
  const first = body.namedChildren.find(
    (child) => child && child.type !== "line_comment" && child.type !== "block_comment",
  );
  if (!first) return false;
  const expression = first.type === "expression_statement" ? first.namedChildren[0] : first;
  return expression?.type === "return_expression";
}

function bodyFacts(body: Node): { assertions: number; patterns: LooseningFact[] } {
  const patterns: LooseningFact[] = [];
  let assertions = 0;
  const visit = (node: Node, swallowed: boolean) => {
    if (node.type === "macro_invocation") {
      const name = macroName(node);
      if (ASSERTION.test(name) || APPROX.has(name)) {
        assertions++;
        patterns.push({ kind: swallowed ? "swallowed" : "asserted", a: norm(node.text) });
        patterns.push(...macroFacts(name, node));
      }
      return;
    }
    if (node.type === "try_expression") assertions++;
    let inside = swallowed;
    if (node.type === "call_expression") {
      const callee = node.childForFieldName("function");
      if (callee?.type === "field_expression") {
        const method = callee.childForFieldName("field")?.text ?? "";
        if (WEAK_METHODS.has(method)) assertions++;
      }
      if (callee && /(?:^|::)catch_unwind$/.test(norm(callee.text))) inside = true;
    }
    for (const child of node.namedChildren) if (child) visit(child, inside);
  };
  visit(body, false);
  return { assertions, patterns };
}

function macroName(node: Node): string {
  return (
    norm(node.childForFieldName("macro")?.text ?? "")
      .split("::")
      .at(-1) ?? ""
  );
}

function macroFacts(name: string, node: Node): LooseningFact[] {
  const tokens = node.namedChildren.find((child) => child?.type === "token_tree");
  const args = splitArgs(tokens?.text ?? "");
  const [first, second] = args;
  if (first === undefined) return [];
  const base = name.replace(/^(?:debug_|prop_)/, "");
  if (base === "assert_eq" && second !== undefined) return equality(first, second);
  if (base === "assert_ne" && second !== undefined) {
    const facts: LooseningFact[] = [];
    for (const [actual, expected] of [
      [first, second],
      [second, first],
    ] as const) {
      const value = numberOf(expected);
      if (value !== null) facts.push({ kind: "num", a: subject(actual), op: "!=", n: value });
    }
    return facts;
  }
  if (base === "assert_matches" && second !== undefined)
    return [{ kind: "member", a: norm(first), b: variant(second), mode: "element" }];
  if (APPROX.has(name) && second !== undefined) {
    const tol: Record<string, number> = {};
    for (const arg of args.slice(2)) {
      const [key = "", value = ""] = arg.split("=").map((part) => part.trim());
      const amount = numberOf(value);
      const kind = TOLERANCE[key];
      if (kind && amount !== null) tol[kind] = amount;
    }
    return [{ kind: "approx", a: norm(first), b: norm(second), tol }];
  }
  if (base === "assert") return condition(first);
  return [];
}

function equality(first: string, second: string): LooseningFact[] {
  const aLit = literal(first);
  const bLit = literal(second);
  const facts: LooseningFact[] = [
    {
      kind: "eq",
      a: norm(first),
      b: norm(second),
      aConst: constant(first),
      bConst: constant(second),
      ...(aLit ? { aLit } : {}),
      ...(bLit ? { bLit } : {}),
    },
  ];
  for (const [actual, expected] of [
    [first, second],
    [second, first],
  ] as const) {
    const value = numberOf(expected);
    if (value !== null) facts.push({ kind: "num", a: subject(actual), op: "==", n: value });
  }
  return facts;
}

function condition(text: string): LooseningFact[] {
  const expression = norm(text);
  const negated = /^!(.+)\.is_empty\(\)$/.exec(expression);
  if (negated?.[1] && balanced(negated[1])) return [{ kind: "truthy", a: `len:${negated[1]}` }];
  const matches = /^matches!\((.*)\)$/s.exec(expression);
  if (matches?.[1] !== undefined) {
    const [value, pattern] = splitArgs(`(${matches[1]})`);
    if (value !== undefined && pattern !== undefined)
      return [{ kind: "member", a: norm(value), b: variant(pattern), mode: "element" }];
  }
  const method = /^(.+)\.(contains|is_ok|is_err|is_some)\((.*)\)$/s.exec(expression);
  if (method?.[1] && balanced(method[1]) && balanced(method[3] ?? "")) {
    const [, receiver, name = "", argument = ""] = method;
    if (name === "contains" && argument) {
      const item = argument.replace(/^&/, "");
      const bLit = literal(item);
      return [{ kind: "member", a: receiver, b: item, mode: "element", ...(bLit ? { bLit } : {}) }];
    }
    if (VARIANTS[name] && !argument)
      return [{ kind: "member", a: receiver, b: VARIANTS[name] as string, mode: "element" }];
  }
  const comparison = topLevelComparison(expression);
  if (comparison) {
    const { left, op, right } = comparison;
    if (op === "==") return equality(left, right);
    const approx = /^\((.+)-(.+)\)\.abs\(\)$/s.exec(left);
    const tolerance = numberOf(right);
    if (
      approx?.[1] &&
      approx[2] &&
      (op === "<" || op === "<=") &&
      tolerance !== null &&
      balanced(approx[1])
    )
      return [{ kind: "approx", a: approx[1], b: approx[2], tol: { abs: tolerance } }];
    const rightValue = numberOf(right);
    if (rightValue !== null) return [{ kind: "num", a: subject(left), op, n: rightValue }];
    const leftValue = numberOf(left);
    if (leftValue !== null) return [{ kind: "num", a: subject(right), op: FLIP[op], n: leftValue }];
    return [];
  }
  return [{ kind: "truthy", a: subject(expression) }];
}

function topLevelComparison(text: string): { left: string; op: Bound; right: string } | null {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"') {
      index = skipString(text, index);
      continue;
    }
    if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    if (depth !== 0) continue;
    const pair = text.slice(index, index + 2);
    const op =
      (["==", "!=", ">=", "<="] as const).find((candidate) => candidate === pair) ??
      ((char === "<" || char === ">") &&
      !["=", char].includes(text[index + 1] ?? "") &&
      !["-", "=", char].includes(text[index - 1] ?? "")
        ? (char as Bound)
        : undefined);
    if (!op) continue;
    const left = text.slice(0, index);
    const right = text.slice(index + op.length);
    if (!left || !right || /[&|]{2}/.test(`${left}${right}`.replace(/"(?:[^"\\]|\\.)*"/g, "")))
      return null;
    if (op === "<" && left.endsWith("::")) return null;
    return { left, op, right };
  }
  return null;
}

function balanced(text: string): boolean {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"') index = skipString(text, index);
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char) && --depth < 0) return false;
  }
  return depth === 0;
}

function skipString(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === '"') return index;
  }
  return text.length;
}

export function splitArgs(tokens: string): string[] {
  const inner = tokens.trim().slice(1, -1);
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < inner.length; index++) {
    const char = inner[index] as string;
    if (char === '"') index = skipString(inner, index);
    else if (char === "'" && /^'(?:[^'\\]|\\.[^']*)'/.test(inner.slice(index)))
      index = inner.indexOf("'", index + 2);
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    else if (char === "," && depth === 0) {
      args.push(inner.slice(start, index).trim());
      start = index + 1;
    }
  }
  const last = inner.slice(start).trim();
  if (last) args.push(last);
  return args;
}

export function norm(text: string): string {
  let result = "";
  let pending = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"') {
      const end = skipString(text, index);
      if (pending && /\w$/.test(result)) result += " ";
      pending = false;
      result += text.slice(index, end + 1);
      index = end;
    } else if (/\s/.test(char)) {
      pending = true;
    } else {
      if (pending && /\w$/.test(result) && /\w/.test(char)) result += " ";
      pending = false;
      result += char;
    }
  }
  return result;
}

function subject(text: string): string {
  const value = norm(text);
  const length = /^(.+)\.len\(\)$/.exec(value);
  return length?.[1] && balanced(length[1]) ? `len:${length[1]}` : value;
}

function numberOf(text: string): number | null {
  const value = norm(text).replace(/_/g, "");
  const match = /^(-?)(\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:[iuf](?:8|16|32|64|128|size))?$/.exec(value);
  if (!match) return null;
  const number = Number(`${match[1]}${match[2]}`);
  return Number.isFinite(number) ? number : null;
}

function constant(text: string): boolean {
  const value = norm(text);
  return (
    numberOf(value) !== null ||
    /^(?:true|false|None|b?"(?:[^"\\]|\\.)*"|b?'(?:[^'\\]|\\.)+')$/.test(value) ||
    /^[A-Z][A-Z0-9_]*$/.test(value)
  );
}

function literal(text: string): Literal | undefined {
  const value = norm(text);
  const string = /^"((?:[^"\\]|\\.)*)"(?:\.to_string\(\)|\.to_owned\(\)|\.into\(\))?$/.exec(value);
  if (string) return { text: string[1] ?? "" };
  const list = /^(?:vec!)?\[(.*)\]$/s.exec(value);
  if (list) return { elems: splitArgs(`[${list[1]}]`).map(norm) };
  const call = /^((?:[A-Za-z_][A-Za-z0-9_]*::)*[A-Z][A-Za-z0-9_]*)[({]/.exec(value);
  if (call?.[1]) return { elems: [call[1]] };
  return undefined;
}

function variant(pattern: string): string {
  const value = norm(pattern);
  const head = /^((?:[A-Za-z_][A-Za-z0-9_]*::)*[A-Za-z_][A-Za-z0-9_]*)(?:[({].*)?$/s.exec(value);
  return head?.[1] ?? value;
}

function hash(text: string): string {
  return createHash("sha256")
    .update(norm(text.replace(/\/\/[^\n]*/g, "")))
    .digest("hex")
    .slice(0, 16);
}
