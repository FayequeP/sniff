import { createHash } from "node:crypto";
import type { Node, Parser } from "web-tree-sitter";
import type { Literal, LooseningFact } from "../../weakening/loosening.js";
import type { TestFacts } from "../types.js";

const COMMENTS = new Set(["comment"]);

interface Attribute {
  name: string;
  args: Node[];
  text: string;
}

interface Facts {
  assertions: number;
  patterns: LooseningFact[];
  skips: string[];
  expectsPanic: boolean;
}

export function scanPhp(parser: Parser, source: string): TestFacts[] | string {
  const tree = parser.parse(source);
  if (!tree) return "the PHP parser returned no tree";
  try {
    const root = tree.rootNode;
    if (root.hasError) {
      const error = firstError(root);
      return `PHP syntax error at line ${(error?.startPosition.row ?? 0) + 1}`;
    }
    const tests: TestFacts[] = [];
    collect(root, [], tests);
    return tests;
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

function collect(container: Node, described: string[], tests: TestFacts[]): void {
  for (const item of container.namedChildren) {
    if (!item) continue;
    if (item.type === "class_declaration") {
      collectClass(item, tests);
      continue;
    }
    if (item.type === "function_call_expression") {
      const name = callName(item);
      if (name === "test" || name === "it") {
        const test = pestTest(item, described);
        if (test) tests.push(test);
        continue;
      }
      if (name === "describe") {
        collectDescribe(item, described, tests);
        continue;
      }
    }
    collect(item, described, tests);
  }
}

function collectClass(declaration: Node, tests: TestFacts[]): void {
  if (!isTestClass(declaration)) return;
  const body = declaration.childForFieldName("body");
  if (!body) return;
  const classAttributes = attributesOf(declaration);
  const classDoc = docCommentOf(declaration);
  for (const member of body.namedChildren) {
    if (member?.type !== "method_declaration") continue;
    const test = phpunitTest(member, classAttributes, classDoc);
    if (test) tests.push(test);
  }
}

function isTestClass(declaration: Node): boolean {
  const base = declaration.namedChildren.find((child) => child?.type === "base_clause");
  return base?.text.includes("TestCase") ?? false;
}

function phpunitTest(
  method: Node,
  classAttributes: Attribute[],
  classDoc: string,
): TestFacts | null {
  const own = attributesOf(method);
  const attributes = [...classAttributes, ...own];
  const nameNode = method.childForFieldName("name");
  const body = method.childForFieldName("body");
  if (!nameNode || !body) return null;
  const visibility = method.namedChildren.find(
    (child) => child?.type === "visibility_modifier",
  )?.text;
  if (visibility === "protected" || visibility === "private") return null;
  const name = nameNode.text;
  if (!name.startsWith("test") && !own.some((attribute) => attribute.name === "Test")) return null;
  const facts = bodyFacts(body);
  const skips = [
    ...facts.skips,
    ...gateSkips(attributes, undefined),
    ...docGateSkips(`${classDoc}\n${docCommentOf(method)}`, undefined),
  ];
  return {
    name,
    line: nameNode.startPosition.row + 1,
    hash: hash(body),
    assertions: facts.assertions,
    skips,
    expectsPanic: facts.expectsPanic,
    params: paramsOf(method, own),
    patterns: facts.patterns,
  };
}

function pestTest(call: Node, described: string[]): TestFacts | null {
  const args = argumentsOf(call);
  const description = stringValue(args[0]);
  const closure = args[1];
  if (description === null || !closure) return null;
  if (closure.type !== "anonymous_function" && closure.type !== "arrow_function") return null;
  const body = closure.childForFieldName("body");
  if (!body) return null;
  const label = callName(call) === "it" ? `it ${description}` : description;
  const facts = bodyFacts(body);
  return {
    name: [...described, label].join(" → "),
    line: call.startPosition.row + 1,
    hash: hash(body),
    assertions: facts.assertions,
    skips: [...facts.skips, ...chainSkips(call)],
    expectsPanic: facts.expectsPanic || chainExpectsPanic(call),
    params: [],
    patterns: facts.patterns,
  };
}

function collectDescribe(call: Node, described: string[], tests: TestFacts[]): void {
  const args = argumentsOf(call);
  const name = stringValue(args[0]);
  const closure = args[1];
  if (name === null || !closure) return;
  const body = closure.childForFieldName("body");
  if (body) collect(body, [...described, name], tests);
}

function chainSkips(call: Node): string[] {
  const skips: string[] = [];
  for (const { name, args } of chain(call)) {
    if (name === "skip" && skipRequested(args)) skips.push("->skip()");
    else if (name === "todo") skips.push("->todo()");
  }
  return skips;
}

function chainExpectsPanic(call: Node): boolean {
  return chain(call).some(
    ({ name, args }) =>
      name === "throws" || (name === "throwsIf" && booleanValue(args[0]) === true),
  );
}

function chain(call: Node): { name: string; args: Node[] }[] {
  const links: { name: string; args: Node[] }[] = [];
  let current: Node = call;
  for (let parent = current.parent; parent; parent = current.parent) {
    if (
      parent.type !== "member_call_expression" ||
      !parent.childForFieldName("object")?.equals(current)
    )
      break;
    links.push({ name: parent.childForFieldName("name")?.text ?? "", args: argumentsOf(parent) });
    current = parent;
  }
  return links;
}

function skipRequested(args: Node[]): boolean {
  const first = args[0];
  if (!first) return true;
  if (stringValue(first) !== null) return true;
  return booleanValue(first) === true;
}

function booleanValue(node: Node | undefined): boolean | null {
  if (node?.type !== "boolean") return null;
  return node.text.toLowerCase() === "true";
}

function bodyFacts(body: Node): Facts {
  const facts: Facts = { assertions: 0, patterns: [], skips: [], expectsPanic: false };
  visit(body, false, facts);
  return facts;
}

function visit(node: Node, swallowed: boolean, facts: Facts): void {
  switch (node.type) {
    case "member_call_expression":
      callFacts(node, "member", swallowed, facts);
      break;
    case "scoped_call_expression":
      callFacts(node, "scoped", swallowed, facts);
      break;
    case "function_call_expression": {
      const name = callName(node);
      if (name === "markTestSkipped" || name === "markTestIncomplete") facts.skips.push(name);
      else if (name === "throws") facts.expectsPanic = true;
      else if (name === "expect") expectationChain(node, swallowed, facts);
      break;
    }
    case "try_statement": {
      const body = node.childForFieldName("body");
      const catches = node.namedChildren.filter(
        (child): child is Node => child?.type === "catch_clause",
      );
      const swallows = catches.some((clause) => !hasThrow(clause));
      if (body) visit(body, swallowed || swallows, facts);
      for (const clause of catches) visit(clause, swallowed, facts);
      for (const child of node.namedChildren) {
        if (!child) continue;
        if (body?.equals(child)) continue;
        if (catches.some((clause) => clause.equals(child))) continue;
        visit(child, swallowed, facts);
      }
      return;
    }
  }
  for (const child of node.namedChildren) if (child) visit(child, swallowed, facts);
}

function hasThrow(node: Node): boolean {
  if (node.type === "throw_expression") return true;
  return node.namedChildren.some((child) => child !== null && hasThrow(child));
}

function callFacts(node: Node, kind: "member" | "scoped", swallowed: boolean, facts: Facts): void {
  const name = node.childForFieldName("name")?.text ?? "";
  const receiver =
    kind === "member" ? node.childForFieldName("object") : node.childForFieldName("scope");
  const isThis = kind === "member" && receiver?.text === "$this";
  const isStatic = kind === "scoped" && (receiver?.text === "self" || receiver?.text === "static");
  if (!isThis && !isStatic) return;
  const args = argumentsOf(node);
  if (name.startsWith("assert")) {
    facts.assertions++;
    facts.patterns.push({ kind: swallowed ? "swallowed" : "asserted", a: norm(node.text) });
    facts.patterns.push(...assertionFacts(name, args));
  } else if (name.startsWith("expectException")) {
    facts.expectsPanic = true;
  } else if (name === "markTestSkipped" || name === "markTestIncomplete") {
    facts.skips.push(name);
  }
}

function assertionFacts(name: string, args: Node[]): LooseningFact[] {
  const facts: LooseningFact[] = [];
  const [first, second, third] = args;
  switch (name) {
    case "assertSame":
    case "assertEquals":
    case "assertNotSame":
    case "assertNotEquals":
    case "assertNotEqualsCanonicalizing":
      if (first && second) facts.push(...equality(first, second));
      break;
    case "assertContains":
    case "assertStringContainsString":
    case "assertStringContainsStringIgnoringCase":
      if (first && second) facts.push(memberFact(second, first));
      break;
    case "assertArrayHasKey":
      if (first && second) facts.push(memberFact(second, first));
      break;
    case "assertCount": {
      const value = numberOf(first);
      if (second && value !== null)
        facts.push({ kind: "num", a: subject(second), op: "==", n: value });
      break;
    }
    case "assertGreaterThan":
    case "assertGreaterThanOrEqual":
    case "assertLessThan":
    case "assertLessThanOrEqual": {
      const value = numberOf(first);
      const ops: Record<string, ">" | ">=" | "<" | "<="> = {
        assertGreaterThan: ">",
        assertGreaterThanOrEqual: ">=",
        assertLessThan: "<",
        assertLessThanOrEqual: "<=",
      };
      if (second && value !== null)
        facts.push({ kind: "num", a: subject(second), op: ops[name] ?? ">", n: value });
      break;
    }
    case "assertNotEmpty":
    case "assertNotNull":
    case "assertNotFalse":
    case "assertTrue":
      if (first) facts.push({ kind: "truthy", a: subject(first) });
      break;
    case "assertEqualsWithDelta":
      if (first && second) {
        facts.push(...equality(first, second));
        const delta = numberOf(third);
        if (delta !== null)
          facts.push({ kind: "approx", a: norm(first.text), b: norm(second.text), tol: { delta } });
      }
      break;
    case "assertThat": {
      if (!first || !second || second.type !== "object_creation_expression") break;
      const cls = second.namedChildren.find((child) => child?.type === "name")?.text ?? "";
      const constraint = argumentsOf(second);
      const delta = numberOf(constraint[1]);
      if (/IsEqualWithDelta$/.test(cls) && constraint[0] && delta !== null)
        facts.push({
          kind: "approx",
          a: subject(first),
          b: norm(constraint[0].text),
          tol: { delta },
        });
      break;
    }
  }
  return facts;
}

function memberFact(container: Node, item: Node): LooseningFact {
  const aLit = literal(container);
  const bLit = literal(item);
  return {
    kind: "member",
    a: subject(container),
    b: norm(item.text),
    mode: "element",
    ...(aLit ? { aLit } : {}),
    ...(bLit ? { bLit } : {}),
  };
}

function expectationChain(root: Node, swallowed: boolean, facts: Facts): void {
  let current: Node = root;
  let subjectNode: Node | null = argumentsOf(root)[0] ?? null;
  let negated = false;
  for (let parent = current.parent; parent; parent = current.parent) {
    if (parent.type !== "member_call_expression" && parent.type !== "member_access_expression")
      break;
    if (!parent.childForFieldName("object")?.equals(current)) break;
    if (parent.type === "member_access_expression") {
      if (parent.childForFieldName("name")?.text === "not") negated = true;
    } else {
      const name = parent.childForFieldName("name")?.text ?? "";
      const args = argumentsOf(parent);
      if (name === "and") {
        subjectNode = args[0] ?? subjectNode;
      } else {
        facts.assertions++;
        if (name === "toThrow" || name === "throws") facts.expectsPanic = true;
        facts.patterns.push({ kind: swallowed ? "swallowed" : "asserted", a: norm(parent.text) });
        facts.patterns.push(...matcherFacts(name, subjectNode, args, negated));
        negated = false;
      }
    }
    current = parent;
  }
}

function matcherFacts(
  name: string,
  subjectNode: Node | null,
  args: Node[],
  negated: boolean,
): LooseningFact[] {
  const facts: LooseningFact[] = [];
  const [first] = args;
  const target = subject(subjectNode ?? undefined);
  switch (name) {
    case "toBe":
    case "toEqual":
    case "toStrictEqual":
      if (subjectNode && first) facts.push(...equality(subjectNode, first));
      break;
    case "toContain":
    case "toContainEqual":
      if (subjectNode && first) facts.push(memberFact(subjectNode, first));
      break;
    case "toHaveCount": {
      const value = numberOf(first);
      if (subjectNode && value !== null)
        facts.push({ kind: "num", a: `len:${target}`, op: "==", n: value });
      break;
    }
    case "toHaveLength": {
      const value = numberOf(first);
      if (subjectNode && value !== null)
        facts.push({ kind: "num", a: `len:${target}`, op: "==", n: value });
      break;
    }
    case "toBeGreaterThan":
    case "toBeGreaterThanOrEqual":
    case "toBeLessThan":
    case "toBeLessThanOrEqual": {
      const value = numberOf(first);
      const ops: Record<string, ">" | ">=" | "<" | "<="> = {
        toBeGreaterThan: ">",
        toBeGreaterThanOrEqual: ">=",
        toBeLessThan: "<",
        toBeLessThanOrEqual: "<=",
      };
      if (subjectNode && value !== null)
        facts.push({ kind: "num", a: target, op: ops[name] ?? ">", n: value });
      break;
    }
    case "toBeTruthy":
      if (subjectNode) facts.push({ kind: "truthy", a: target });
      break;
    case "toBeEmpty":
      if (subjectNode && negated) facts.push({ kind: "truthy", a: target });
      break;
    case "toEqualWithDelta": {
      const delta = numberOf(args[1]);
      if (subjectNode && first && delta !== null)
        facts.push({ kind: "approx", a: target, b: norm(first.text), tol: { delta } });
      break;
    }
    case "toThrow":
    case "throws":
      facts.push({ kind: "asserted", a: `throws:${target}` });
      break;
  }
  return facts;
}

function attributesOf(node: Node): Attribute[] {
  const list = node.childForFieldName("attributes");
  if (!list) return [];
  const attributes: Attribute[] = [];
  for (const group of list.namedChildren) {
    if (group?.type !== "attribute_group") continue;
    for (const attribute of group.namedChildren) {
      if (attribute?.type !== "attribute") continue;
      const name = (attribute.namedChildren[0]?.text ?? "").split("\\").at(-1) ?? "";
      attributes.push({ name, args: argumentsOf(attribute), text: norm(attribute.text) });
    }
  }
  return attributes;
}

function gateSkips(attributes: Attribute[], phpVersion: string | undefined): string[] {
  const skips: string[] = [];
  for (const attribute of attributes) {
    if (attribute.name !== "RequiresPhp") continue;
    const constraint = stringValue(attribute.args[0]);
    if (constraint !== null && constraintHolds(constraint, phpVersion) === false)
      skips.push(`#[${attribute.text}]`);
  }
  return skips;
}

export function constraintHolds(
  constraint: string,
  phpVersion: string | undefined,
): boolean | null {
  if (phpVersion === undefined) return null;
  const bounds = versionBounds(phpVersion);
  let result: boolean | null = true;
  for (const part of constraint.split(",").map((part) => part.trim())) {
    const match = /^(>=|<=|>|<|==|=|!=)?\s*v?(\d+(?:\.\d+){0,2})$/.exec(part);
    if (!match?.[2] || !match[1]) return null;
    const holds = boundHolds(match[1], match[2], bounds);
    if (holds === false) return false;
    if (holds === null) result = null;
  }
  return result;
}

interface VersionBounds {
  low: number[];
  high: number[] | null;
}

function versionBounds(version: string): VersionBounds {
  const parts = version.split(".").map(Number);
  if (parts.length >= 3) return { low: parts.slice(0, 3), high: null };
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  return { low: [major, minor, 0], high: [major, minor + 1, 0] };
}

function boundHolds(op: string, target: string, { low, high }: VersionBounds): boolean | null {
  const value = target.split(".").map(Number);
  const min = compareParts(low, value);
  const max = high ? compareParts(high, value) : min;
  switch (op) {
    case ">":
      return min > 0 ? true : max <= 0 ? false : null;
    case ">=":
      return min >= 0 ? true : max <= 0 ? false : null;
    case "<":
      return max <= 0 ? true : min >= 0 ? false : null;
    case "<=":
      return max <= 0 ? true : min > 0 ? false : null;
    case "==":
    case "=":
      if (high === null) return min === 0;
      return min > 0 || max <= 0 ? false : null;
    case "!=":
      if (high === null) return min !== 0;
      return min > 0 || max <= 0 ? true : null;
  }
  return null;
}

function compareParts(left: number[], right: number[]): number {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function docCommentOf(node: Node): string {
  const parts: string[] = [];
  for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
    if (sibling.type !== "comment") break;
    parts.unshift(sibling.text);
  }
  return parts.join("\n");
}

function docGateSkips(comment: string, phpVersion: string | undefined): string[] {
  const skips: string[] = [];
  for (const match of comment.matchAll(/@requires\s+PHP\s+([^\n*]+)/g)) {
    const constraint = (match[1] ?? "").trim();
    if (constraint && constraintHolds(constraint, phpVersion) === false)
      skips.push(`@requires PHP ${constraint}`);
  }
  return skips;
}

function paramsOf(method: Node, attributes: Attribute[]): TestFacts["params"] {
  const params: TestFacts["params"] = [];
  let inline = 0;
  for (const attribute of attributes) {
    if (attribute.name === "DataProvider") {
      const provider = stringValue(attribute.args[0]);
      if (provider === null) continue;
      params.push({ group: provider, rows: providerRows(method, provider) });
    } else if (attribute.name === "DataProviderExternal") {
      const owner = attribute.args[0]?.text.replace(/::class$/, "") ?? "";
      const provider = stringValue(attribute.args[1]);
      if (provider === null) continue;
      const own = owner === "" || owner.endsWith(methodClass(method) ?? "\u0000");
      params.push({
        group: `${owner}::${provider}`,
        rows: own ? providerRows(method, provider) : null,
      });
    } else if (attribute.name === "TestWith") {
      let group = params.find((entry) => entry.group === "TestWith");
      if (!group) {
        group = { group: "TestWith", rows: [] };
        params.push(group);
      }
      const named = stringValue(attribute.args[1]);
      group.rows?.push({ key: named ?? `#${inline}`, skips: [] });
      if (named === null) inline++;
    }
  }
  for (const match of docCommentOf(method).matchAll(/@dataProvider\s+(\w+)/g)) {
    const provider = match[1] ?? "";
    if (provider) params.push({ group: provider, rows: providerRows(method, provider) });
  }
  return params;
}

function methodClass(method: Node): string | null {
  const declaration = method.parent?.parent;
  return declaration?.type === "class_declaration"
    ? (declaration.childForFieldName("name")?.text ?? null)
    : null;
}

function providerRows(method: Node, provider: string): { key: string; skips: string[] }[] | null {
  const container = method.parent;
  if (!container) return null;
  const declaration = container.namedChildren.find(
    (child) =>
      child?.type === "method_declaration" && child.childForFieldName("name")?.text === provider,
  );
  const body = declaration?.childForFieldName("body");
  if (!body) return null;
  const statements = body.namedChildren.filter(
    (child): child is Node => !!child && !COMMENTS.has(child.type),
  );
  if (statements.length !== 1 || statements[0]?.type !== "return_statement") return null;
  const expression = statements[0].namedChildren.find(
    (child): child is Node => child?.type === "array_creation_expression",
  );
  return expression ? arrayRows(expression) : null;
}

function arrayRows(array: Node): { key: string; skips: string[] }[] | null {
  const rows: { key: string; skips: string[] }[] = [];
  let next = 0;
  for (const element of array.namedChildren) {
    if (!element) continue;
    if (element.type !== "array_element_initializer") return null;
    const parts = element.namedChildren.filter((child): child is Node => !!child);
    const arrow = element.children.some((child) => child?.type === "=>");
    if (arrow) {
      const [keyNode, value] = parts;
      if (!keyNode || !value || parts.length !== 2) return null;
      const named = stringValue(keyNode);
      if (named !== null) rows.push({ key: named, skips: [] });
      else if (integerKey(keyNode) !== null) rows.push({ key: `#${next++}`, skips: [] });
      else return null;
    } else {
      if (parts[0]?.type === "variadic_unpacking") return null;
      rows.push({ key: `#${next++}`, skips: [] });
    }
  }
  return rows;
}

function integerKey(node: Node): number | null {
  const value = numberOf(node);
  return value !== null && Number.isInteger(value) ? value : null;
}

function callName(node: Node): string {
  const callee = node.childForFieldName("function") ?? node.childForFieldName("name");
  return (callee?.text ?? "").split("\\").at(-1) ?? "";
}

function argumentsOf(node: Node): Node[] {
  const args =
    node.childForFieldName("arguments") ??
    node.childForFieldName("parameters") ??
    node.namedChildren.find((child) => child?.type === "arguments");
  if (!args) return [];
  return args.namedChildren
    .filter((argument): argument is Node => argument?.type === "argument")
    .map((argument) => argument.namedChildren.find((child): child is Node => !!child) ?? argument);
}

function stringValue(node: Node | undefined): string | null {
  if (!node || (node.type !== "string" && node.type !== "encapsed_string")) return null;
  let value = "";
  for (const child of node.namedChildren) {
    if (!child) continue;
    if (child.type !== "string_content") return null;
    value += child.text;
  }
  return value;
}

function numberOf(node: Node | undefined): number | null {
  if (!node) return null;
  const text = norm(node.text).replace(/_/g, "");
  const match = /^(-?)(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(text);
  if (!match) return null;
  const value = Number(`${match[1]}${match[2]}`);
  return Number.isFinite(value) ? value : null;
}

function subject(node: Node | undefined): string {
  if (!node) return "";
  if (node.type === "function_call_expression" && callName(node) === "count") {
    const argument = argumentsOf(node)[0];
    if (argument) return `len:${subject(argument)}`;
  }
  return norm(node.text);
}

function isConst(node: Node): boolean {
  switch (node.type) {
    case "variable_name":
    case "member_access_expression":
    case "member_call_expression":
    case "scoped_call_expression":
    case "function_call_expression":
    case "object_creation_expression":
    case "update_expression":
      return false;
    case "string":
    case "encapsed_string":
    case "integer":
    case "float":
    case "boolean":
    case "null":
    case "class_constant_access_expression":
      return true;
    default:
      return node.namedChildren.every((child) => !child || isConst(child));
  }
}

function literal(node: Node | undefined): Literal | undefined {
  if (!node) return undefined;
  const text = stringValue(node);
  if (text !== null) return { text };
  if (node.type === "array_creation_expression") {
    const elems: string[] = [];
    for (const element of node.namedChildren) {
      if (!element) continue;
      if (element.type !== "array_element_initializer") return undefined;
      if (
        element.children.some(
          (child) => child?.type === "=>" || child?.type === "variadic_unpacking",
        )
      )
        return undefined;
      const value = element.namedChildren.find((child): child is Node => !!child);
      if (!value) return undefined;
      elems.push(norm(value.text));
    }
    return { elems };
  }
  if (node.type === "class_constant_access_expression") return { elems: [norm(node.text)] };
  return undefined;
}

function equality(first: Node, second: Node): LooseningFact[] {
  const aLit = literal(first);
  const bLit = literal(second);
  const facts: LooseningFact[] = [
    {
      kind: "eq",
      a: norm(first.text),
      b: norm(second.text),
      aConst: isConst(first),
      bConst: isConst(second),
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

function hash(node: Node): string {
  return createHash("sha256").update(leafTokens(node).join(" ")).digest("hex").slice(0, 16);
}

function leafTokens(node: Node, out: string[] = []): string[] {
  if (COMMENTS.has(node.type)) return out;
  if (node.childCount === 0) {
    if (node.text) out.push(node.text);
    return out;
  }
  for (const child of node.children) if (child) leafTokens(child, out);
  return out;
}

export function norm(text: string): string {
  let result = "";
  let pending = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"' || char === "'") {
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

function skipString(text: string, start: number): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === quote) return index;
  }
  return text.length;
}
