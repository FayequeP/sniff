import { createHash } from "node:crypto";
import type { Node, Parser } from "web-tree-sitter";
import type { LooseningFact } from "../../weakening/loosening.js";
import type { TestFacts } from "../types.js";

type Literal = { elems?: string[]; props?: string[]; text?: string };
type Bound = "==" | "!=" | ">" | ">=" | "<" | "<=";

const COMMENTS = new Set(["comment"]);
const EXAMPLES = new Set([
  "it",
  "specify",
  "example",
  "focus",
  "fit",
  "fexample",
  "xit",
  "xexample",
  "skip",
  "pending",
]);
const GROUPS = new Set([
  "describe",
  "context",
  "feature",
  "xdescribe",
  "xcontext",
  "fdescribe",
  "shared_examples",
  "shared_examples_for",
  "shared_context",
]);
const INCLUSIONS = new Set([
  "it_behaves_like",
  "it_should_behave_like",
  "include_examples",
  "include_context",
]);
const SKIPPED_EXAMPLES = new Set(["xit", "xexample"]);
const SKIPPED_GROUPS = new Set(["xdescribe", "xcontext"]);
const ASSERTION = /^(?:assert(?:_|$)|refute(?:_|$)|must_\w|wont_\w)/;
const MATCHER_METHODS = new Set(["to", "not_to", "to_not"]);
const FLIP: Record<Bound, Bound> = {
  "==": "==",
  "!=": "!=",
  ">": "<",
  ">=": "<=",
  "<": ">",
  "<=": ">=",
};

interface Context {
  rspec: string[];
  rspecSkips: string[];
  minitestClass: string;
  minitestKind: "test" | "spec" | null;
  minitestChain: string[];
  minitestSkips: string[];
  namespace: string[];
}

interface BodyFacts {
  assertions: number;
  patterns: LooseningFact[];
}

export function scanRuby(parser: Parser, source: string): TestFacts[] | string {
  const tree = parser.parse(source);
  if (!tree) return "the Ruby parser returned no tree";
  try {
    const root = tree.rootNode;
    if (root.hasError) {
      const error = firstError(root);
      return `Ruby syntax error at line ${(error?.startPosition.row ?? 0) + 1}`;
    }
    const tests: TestFacts[] = [];
    walk(root, emptyContext(), tests);
    return tests;
  } finally {
    tree.delete();
  }
}

function emptyContext(): Context {
  return {
    rspec: [],
    rspecSkips: [],
    minitestClass: "",
    minitestKind: null,
    minitestChain: [],
    minitestSkips: [],
    namespace: [],
  };
}

function firstError(node: Node): Node | null {
  if (node.type === "ERROR" || node.isMissing) return node;
  for (const child of node.children) {
    if (child && (child.hasError || child.isMissing)) return firstError(child) ?? child;
  }
  return null;
}

function walk(node: Node, context: Context, tests: TestFacts[]): void {
  if (node.type === "method") {
    minitestMethod(node, context, tests);
    return;
  }
  if (node.type === "class") {
    scanClass(node, context, tests);
    return;
  }
  if (node.type === "module") {
    scanModule(node, context, tests);
    return;
  }
  if (node.type === "call") {
    scanCall(node, context, tests);
    return;
  }
  if (node.type === "identifier") {
    if (context.minitestKind === null && EXAMPLES.has(node.text)) {
      const fact = exampleFact(node.text, "", node, null, [], context.rspecSkips);
      fact.name = [...context.rspec, fact.name].filter(Boolean).join(" ");
      tests.push(fact);
    }
    return;
  }
  for (const child of node.namedChildren) if (child) walk(child, context, tests);
}

function scanModule(node: Node, context: Context, tests: TestFacts[]): void {
  const name = node.childForFieldName("name")?.text ?? "";
  const body = node.childForFieldName("body");
  const next = { ...context, namespace: nestedNamespace(context.namespace, name) };
  if (!body) return;
  for (const child of body.namedChildren) if (child) walk(child, next, tests);
}

function scanClass(node: Node, context: Context, tests: TestFacts[]): void {
  const name = node.childForFieldName("name")?.text ?? "";
  const superclass = node
    .childForFieldName("superclass")
    ?.text.replace(/^<\s*/, "")
    .replace(/^::/, "");
  const body = node.childForFieldName("body");
  const identity = name.includes("::")
    ? name.replace(/^::/, "")
    : [...context.namespace, name].filter(Boolean).join("::");
  const kind: "test" | "spec" | null =
    superclass === "Minitest::Test" ? "test" : superclass === "Minitest::Spec" ? "spec" : null;
  const next = {
    ...context,
    namespace: identity.split("::").filter(Boolean),
    ...(kind
      ? { minitestClass: identity, minitestKind: kind, minitestChain: [], minitestSkips: [] }
      : {}),
  };
  if (!body) return;
  for (const child of body.namedChildren) if (child) walk(child, next, tests);
}

function nestedNamespace(namespace: readonly string[], name: string): string[] {
  const qualified = name.includes("::")
    ? name.replace(/^::/, "")
    : [...namespace, name].filter(Boolean).join("::");
  return qualified.split("::").filter(Boolean);
}

function minitestMethod(node: Node, context: Context, tests: TestFacts[]): void {
  const name = node.childForFieldName("name")?.text ?? "";
  if (context.minitestKind === null || !name.startsWith("test_")) return;
  const body = node.childForFieldName("body");
  const facts = body ? bodyFacts(body) : { assertions: 0, patterns: [] };
  tests.push({
    name: `${context.minitestClass}#${name}`,
    line: (node.childForFieldName("name")?.startPosition.row ?? node.startPosition.row) + 1,
    hash: body ? hash(body) : hashText(""),
    assertions: facts.assertions,
    skips: body ? bodySkips(body) : [],
    params: [],
    patterns: facts.patterns,
  });
}

function scanCall(node: Node, context: Context, tests: TestFacts[]): void {
  const name = methodName(node) ?? "";
  const receiver = node.childForFieldName("receiver");
  const allowed = receiver === null || ["RSpec", "Minitest", "self"].includes(receiver.text);
  const specStyle = context.minitestKind === "spec";
  if (allowed && GROUPS.has(name)) {
    if (specStyle) minitestGroup(node, context, tests);
    else rspecGroup(node, name, context, tests);
    return;
  }
  if (allowed && EXAMPLES.has(name)) {
    if (specStyle) minitestExample(node, name, context, tests);
    else rspecExample(node, name, context, tests);
    return;
  }
  if (allowed && INCLUSIONS.has(name)) return;
}

function rspecGroup(node: Node, name: string, context: Context, tests: TestFacts[]): void {
  const block = node.childForFieldName("block");
  if (!block) return;
  const description = describeText(node);
  const skips = [
    ...context.rspecSkips,
    ...(SKIPPED_GROUPS.has(name) ? [name] : []),
    ...metadataSkips(node),
  ];
  walkBlock(
    block,
    {
      ...context,
      rspec: [...context.rspec, ...(description ? [description] : [])],
      rspecSkips: skips,
    },
    tests,
  );
}

function rspecExample(node: Node, name: string, context: Context, tests: TestFacts[]): void {
  const block = node.childForFieldName("block");
  const fact = exampleFact(
    name,
    describeText(node),
    node,
    block,
    metadataSkips(node),
    context.rspecSkips,
  );
  fact.name = [...context.rspec, fact.name].filter(Boolean).join(" ");
  tests.push(fact);
}

function minitestGroup(node: Node, context: Context, tests: TestFacts[]): void {
  const block = node.childForFieldName("block");
  if (!block) return;
  const description = describeText(node);
  walkBlock(
    block,
    {
      ...context,
      minitestChain: [...context.minitestChain, ...(description ? [description] : [])],
      minitestSkips: [...context.minitestSkips, ...metadataSkips(node)],
    },
    tests,
  );
}

function minitestExample(node: Node, name: string, context: Context, tests: TestFacts[]): void {
  const block = node.childForFieldName("block");
  const fact = exampleFact(
    name,
    describeText(node),
    node,
    block,
    metadataSkips(node),
    context.minitestSkips,
  );
  fact.name = `${context.minitestClass}#${[...context.minitestChain, fact.name].join(" ")}`;
  tests.push(fact);
}

function exampleFact(
  name: string,
  description: string,
  node: Node,
  block: Node | null,
  metadata: string[],
  inherited: string[],
): TestFacts {
  const line = node.startPosition.row + 1;
  const body = block ? blockBody(block) : null;
  const skips = [...inherited, ...metadata];
  if (SKIPPED_EXAMPLES.has(name) || name === "skip" || name === "pending") skips.push(name);
  if (!block) skips.push("no body");
  if (body) skips.push(...bodySkips(body));
  const facts = body ? bodyFacts(body) : { assertions: 0, patterns: [] };
  return {
    name: description || `example at line ${line}`,
    line,
    hash: body ? hash(body) : hashText(""),
    assertions: facts.assertions,
    skips,
    params: [],
    patterns: facts.patterns,
  };
}

function walkBlock(block: Node, context: Context, tests: TestFacts[]): void {
  const body = blockBody(block);
  if (!body) return;
  for (const child of body.namedChildren) if (child) walk(child, context, tests);
}

function blockBody(block: Node): Node | null {
  return block.childForFieldName("body");
}

function methodName(node: Node): string | null {
  if (node.type === "identifier") return node.text;
  if (node.type !== "call") return null;
  const method = node.childForFieldName("method");
  return method?.text ?? null;
}

function argsOf(node: Node): Node[] {
  const args = node.childForFieldName("arguments");
  if (!args) return [];
  return args.namedChildren.filter(
    (child): child is Node => Boolean(child) && child.type !== "comment",
  );
}

interface ArgSlot {
  node: Node | null;
  pairs: Node[];
}

function argumentSlots(node: Node): ArgSlot[] {
  const slots: ArgSlot[] = [];
  for (const arg of argsOf(node)) {
    if (arg.type === "block_argument") continue;
    if (arg.type === "pair") {
      const last = slots.at(-1);
      if (last && last.node === null) last.pairs.push(arg);
      else slots.push({ node: null, pairs: [arg] });
    } else {
      slots.push({ node: arg, pairs: [] });
    }
  }
  return slots;
}

function describeText(node: Node): string {
  const [first, ...rest] = argumentSlots(node);
  if (!first) return "";
  const parts = [slotText(first)];
  for (const { node: arg } of rest) {
    if (!arg) continue;
    if (arg.type === "string" || /^(?:constant|scope_resolution|identifier)$/.test(arg.type))
      parts.push(argumentText(arg));
  }
  return parts.filter(Boolean).join(" ").trim();
}

function slotText({ node, pairs }: ArgSlot): string {
  if (node) return argumentText(node);
  return pairs.map((pair) => pair.text).join(", ");
}

function argumentText(node: Node): string {
  return node.type === "string" ? stringText(node) : node.text;
}

function stringText(node: Node): string {
  const text = node.text;
  return /^["']/.test(text) && text.length >= 2 ? text.slice(1, -1) : text;
}

function metadataSkips(node: Node): string[] {
  const skips: string[] = [];
  const [, ...rest] = argumentSlots(node);
  for (const { node: arg, pairs } of rest) {
    for (const pair of pairs) skips.push(...pairSkips(pair));
    if (!arg) continue;
    if (arg.type === "hash") {
      for (const child of arg.namedChildren)
        if (child?.type === "pair") skips.push(...pairSkips(child));
    } else if (arg.type === "simple_symbol") {
      const name = arg.text.replace(/^:/, "");
      if (name === "skip" || name === "pending") skips.push(name);
    }
  }
  return skips;
}

function pairSkips(pair: Node): string[] {
  const key = pair.childForFieldName("key")?.text.replace(/^:/, "") ?? "";
  const value = pair.childForFieldName("value");
  if (key === "skip" || key === "pending") {
    if (value?.type === "false" || value?.type === "nil") return [];
    return [key];
  }
  if (key === "if" || key === "unless") return [`${key}:`];
  return [];
}

function bodySkips(body: Node): string[] {
  const skips: string[] = [];
  const visit = (node: Node, scopes: Set<string>[]) => {
    if (node.type === "assignment") {
      const left = node.childForFieldName("left");
      if (left?.type === "identifier") scopes.at(-1)?.add(left.text);
    }
    const local =
      node.type === "do_block" || node.type === "block" || node.type === "lambda"
        ? [...scopes, new Set<string>()]
        : scopes;
    if (node.type === "call") {
      const name = methodName(node);
      if (name === "skip" || name === "pending") skips.push(name);
    } else if (node.type === "identifier") {
      const name = node.text;
      if ((name === "skip" || name === "pending") && !scopes.some((scope) => scope.has(name)))
        skips.push(name);
    }
    for (const child of node.namedChildren) if (child) visit(child, local);
  };
  visit(body, [new Set<string>()]);
  return [...new Set(skips)];
}

function bodyFacts(body: Node): BodyFacts {
  const patterns: LooseningFact[] = [];
  let assertions = 0;
  const record = (node: Node, swallowed: boolean) => {
    patterns.push({ kind: swallowed ? "swallowed" : "asserted", a: norm(node.text) });
  };
  const visit = (node: Node, swallowed: boolean) => {
    if (COMMENTS.has(node.type)) return;
    if (node.type === "begin" || node.type === "body_statement" || node.type === "block_body") {
      const children = node.namedChildren.filter((child): child is Node => Boolean(child));
      const firstRescue = children.findIndex((child) => child.type === "rescue");
      const discards =
        firstRescue >= 0 &&
        children
          .slice(firstRescue)
          .some((child) => child.type === "rescue" && rescueDiscards(child));
      children.forEach((child, index) => {
        visit(child, swallowed || (discards && (firstRescue < 0 || index < firstRescue)));
      });
      return;
    }
    if (node.type === "rescue_modifier") {
      const protectedBody = node.childForFieldName("body");
      const handler = node.childForFieldName("handler");
      const discards = !handler || !/\braise\b/.test(handler.text);
      if (protectedBody) visit(protectedBody, swallowed || discards);
      if (handler) visit(handler, swallowed);
      return;
    }
    if (node.type === "call") {
      const name = methodName(node) ?? "";
      const receiver = node.childForFieldName("receiver");
      if (MATCHER_METHODS.has(name) && receiver && assertionReceiver(receiver)) {
        assertions++;
        record(node, swallowed);
        const matcher = argsOf(node)[0];
        if (matcher) patterns.push(...matcherFacts(subjectText(receiver), matcher));
        return;
      }
      if (name === "should" || name === "should_not") {
        assertions++;
        record(node, swallowed);
        const matcher = argsOf(node)[0];
        if (matcher)
          patterns.push(...matcherFacts(receiver ? norm(receiver.text) : "subject", matcher));
        return;
      }
      if (name === "expect") {
        assertions++;
        record(node, swallowed);
        return;
      }
      if (ASSERTION.test(name) || name === "flunk") {
        assertions++;
        record(node, swallowed);
        patterns.push(...minitestFacts(name, argsOf(node)));
        return;
      }
    }
    if (node.type === "identifier") {
      if (node.text === "is_expected") {
        assertions++;
        record(node, swallowed);
        return;
      }
      if (node.text === "flunk") {
        assertions++;
        record(node, swallowed);
        return;
      }
    }
    for (const child of node.namedChildren) if (child) visit(child, swallowed);
  };
  visit(body, false);
  return { assertions, patterns };
}

function rescueDiscards(node: Node): boolean {
  const body = node.childForFieldName("body");
  if (!body) return true;
  return !/\braise\b/.test(body.text);
}

function assertionReceiver(node: Node): boolean {
  if (node.type === "identifier") return node.text === "is_expected";
  if (node.type === "call") return methodName(node) === "expect";
  return false;
}

function subjectText(node: Node): string {
  if (node.type === "call") {
    const args = argsOf(node);
    if (args[0]) return norm(args[0].text);
  }
  return norm(node.text);
}

function minitestFacts(name: string, args: Node[]): LooseningFact[] {
  const [first, second, third] = args;
  if (name === "assert_equal" && first && second) return equality(first.text, second.text);
  if (name === "assert_includes" && first && second)
    return [member(norm(first.text), norm(second.text), "element")];
  if (name === "assert_operator" && first && second && third) {
    const op = second.text.replace(/^:/, "");
    const n = numberOf(third.text);
    if (isBound(op) && n !== null) return [{ kind: "num", a: subjectOf(first.text), op, n }];
  }
  if (name === "assert_in_delta" && first && second && third) {
    const tolerance = numberOf(third.text);
    if (tolerance !== null)
      return [
        { kind: "approx", a: norm(first.text), b: norm(second.text), tol: { delta: tolerance } },
      ];
  }
  if (name === "refute_nil" && first) return [{ kind: "truthy", a: subjectOf(first.text) }];
  if (name === "refute_empty" && first) return [{ kind: "truthy", a: `len:${norm(first.text)}` }];
  if (name === "assert" && first) return conditionFacts(first);
  return [];
}

function conditionFacts(node: Node): LooseningFact[] {
  if (node.type === "binary") {
    const left = node.childForFieldName("left");
    const op = node.childForFieldName("operator")?.text ?? "";
    const right = node.childForFieldName("right");
    if (left && right && isBound(op)) {
      const rightValue = numberOf(right.text);
      if (rightValue !== null) return [{ kind: "num", a: subjectOf(left.text), op, n: rightValue }];
      const leftValue = numberOf(left.text);
      if (leftValue !== null)
        return [{ kind: "num", a: subjectOf(right.text), op: FLIP[op], n: leftValue }];
    }
  }
  const nonEmpty = /^!(.+)\.empty\?$/.exec(norm(node.text));
  if (nonEmpty?.[1]) return [{ kind: "truthy", a: `len:${nonEmpty[1]}` }];
  return [{ kind: "truthy", a: subjectOf(node.text) }];
}

function matcherFacts(subject: string, matcher: Node): LooseningFact[] {
  const s = subjectOf(subject);
  if (matcher.type === "binary") {
    const left = matcher.childForFieldName("left");
    const op = matcher.childForFieldName("operator")?.text ?? "";
    const right = matcher.childForFieldName("right");
    if (left?.type === "identifier" && left.text === "be" && right && isBound(op)) {
      const n = numberOf(right.text);
      return n === null ? [] : [{ kind: "num", a: s, op, n }];
    }
    return [];
  }
  if (matcher.type === "identifier") {
    return matcher.text === "be_truthy" || matcher.text === "be_present"
      ? [{ kind: "truthy", a: s }]
      : [];
  }
  if (matcher.type !== "call") return [];
  const name = methodName(matcher) ?? "";
  const args = argsOf(matcher);
  const first = args[0];
  if ((name === "eq" || name === "eql" || name === "equal") && first)
    return equality(subject, first.text);
  if (name === "include" && first) return [member(subject, norm(first.text), "element")];
  if (name === "match_array" && first) return [member(subject, norm(first.text), "subset")];
  if (name === "be_truthy" || name === "be_present") return [{ kind: "truthy", a: s }];
  if (name === "of" && first) {
    const receiver = matcher.childForFieldName("receiver");
    if (receiver?.type === "call" && methodName(receiver) === "be_within") {
      const tolerance = numberOf(argsOf(receiver)[0]?.text ?? "");
      if (tolerance !== null) {
        const facts: LooseningFact[] = [
          { kind: "approx", a: s, b: norm(first.text), tol: { abs: tolerance } },
        ];
        const center = numberOf(first.text);
        if (center !== null) {
          facts.push({ kind: "num", a: s, op: ">=", n: center - tolerance });
          facts.push({ kind: "num", a: s, op: "<=", n: center + tolerance });
        }
        return facts;
      }
    }
  }
  return [];
}

function equality(first: string, second: string): LooseningFact[] {
  const a = norm(first);
  const b = norm(second);
  const aLit = literal(a);
  const bLit = literal(b);
  const facts: LooseningFact[] = [
    {
      kind: "eq",
      a,
      b,
      aConst: constant(a),
      bConst: constant(b),
      ...(aLit ? { aLit } : {}),
      ...(bLit ? { bLit } : {}),
    },
  ];
  for (const [actual, expected] of [
    [a, b],
    [b, a],
  ] as const) {
    const value = numberOf(expected);
    if (value !== null) facts.push({ kind: "num", a: subjectOf(actual), op: "==", n: value });
  }
  return facts;
}

function member(a: string, b: string, mode: "element" | "subset"): LooseningFact {
  const bLit = literal(b);
  return { kind: "member", a: norm(a), b: norm(b), mode, ...(bLit ? { bLit } : {}) };
}

function subjectOf(text: string): string {
  const value = norm(text);
  const length = /^(.+)\.(?:size|length)$/.exec(value);
  return length?.[1] && balanced(length[1]) ? `len:${length[1]}` : value;
}

function numberOf(text: string): number | null {
  const value = norm(text).replace(/_/g, "");
  const match = /^(-?)(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/.exec(value);
  if (!match) return null;
  const number = Number(`${match[1]}${match[2]}`);
  return Number.isFinite(number) ? number : null;
}

function constant(text: string): boolean {
  const value = norm(text);
  return (
    numberOf(value) !== null ||
    /^(?:true|false|nil)$/.test(value) ||
    /^:(?:"(?:[^"\\]|\\.)*"|[A-Za-z_]\w*[?!]?)$/.test(value) ||
    /^"(?:[^"\\]|\\.)*"$/.test(value) ||
    /^'(?:[^'\\]|\\.)*'$/.test(value) ||
    /^[A-Z]\w*(?:::[A-Z]\w*)*$/.test(value)
  );
}

function literal(text: string): Literal | undefined {
  const value = norm(text);
  const string = /^"(.*)"$/s.exec(value) ?? /^'(.*)'$/s.exec(value);
  if (string?.[1] !== undefined) return { text: string[1] };
  const list = /^\[(.*)\]$/s.exec(value);
  if (list) return { elems: splitArgs(`[${list[1] ?? ""}]`).map(norm) };
  const hash = /^\{(.*)\}$/s.exec(value);
  if (hash) {
    const props: string[] = [];
    for (const part of splitArgs(`{${hash[1] ?? ""}}`)) {
      const key = /^([A-Za-z_]\w*)\s*:/.exec(part)?.[1];
      if (key) props.push(key);
    }
    return props.length ? { props } : undefined;
  }
  return undefined;
}

function isBound(op: string): op is Bound {
  return op === "==" || op === "!=" || op === ">" || op === ">=" || op === "<" || op === "<=";
}

export function splitArgs(tokens: string): string[] {
  const inner = tokens.trim().slice(1, -1);
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < inner.length; index++) {
    const char = inner[index] as string;
    if (char === '"' || char === "'") index = skipString(inner, index, char);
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

function skipString(text: string, start: number, quote: string): number {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === quote) return index;
  }
  return text.length;
}

export function norm(text: string): string {
  let result = "";
  let pending = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"' || char === "'") {
      const end = skipString(text, index, char);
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

function balanced(text: string): boolean {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"' || char === "'") index = skipString(text, index, char);
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char) && --depth < 0) return false;
  }
  return depth === 0;
}

function liveChildren(node: Node): Node[] {
  return node.children.filter(
    (child): child is Node => Boolean(child) && !COMMENTS.has(child.type),
  );
}

function tokenText(node: Node): string {
  if (COMMENTS.has(node.type)) return "";
  if (node.childCount === 0) return node.text;
  return liveChildren(node).map(tokenText).filter(Boolean).join(" ");
}

function hash(node: Node): string {
  return hashText(tokenText(node));
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
